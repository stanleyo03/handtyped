import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { addHook, hasHook, removeHook } from './core/hookConfig.ts';
import { createHandler } from './core/intake.ts';
import { applyChoice, isTyped, KINDS, skippedPart } from './core/kinds.ts';
import { askClaude } from './core/explain.ts';
import { isExcluded } from './core/paths.ts';
import { ChangeQueue } from './core/queue.ts';
import { Snooze } from './core/snooze.ts';
import { THEME_SETTINGS } from './editorTheme.ts';
import { History } from './history.ts';
import { INSTALLED_FILE, type Installed } from './hook/installed.ts';
import { OverviewPanel } from './overviewPanel.ts';
import { Overviews } from './overviews.ts';
import { TypingPanel } from './panel.ts';
import { ProgressPanel } from './progressPanel.ts';
import { projectAt } from './projects.ts';
import { type Server, startServer } from './server.ts';
import { claudeProgram, preferences, savePreference } from './settings.ts';

const MINUTE_MS = 60_000;
const SNOOZE_CHECK_MS = 5_000;
const OVERVIEW_TIMEOUT_MS = 180_000;
const HOOK_FILE = 'handtyped-hook.mjs';
let server: Server | undefined;

const openFolders = () => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const queue = new ChangeQueue();
  const snooze = new Snooze();
  const history = new History(context.globalStorageUri.fsPath);
  const progress = new ProgressPanel(context.extensionUri, history);
  const closing = new AbortController();
  const overviews = new Overviews(context.storageUri?.fsPath, (prompt) =>
    askClaude(prompt, { ...claudeProgram(), signal: closing.signal, timeoutMs: OVERVIEW_TIMEOUT_MS }),
  );
  const overview = new OverviewPanel(context.extensionUri, overviews);
  const panel = new TypingPanel({ extensionUri: context.extensionUri, queue, snooze, overviews, record: (entry) => void history.add(entry) });
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  const updateStatus = () => {
    if (snooze.active()) {
      const until = snooze.until();
      const time = until === null ? '' : ` until ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      status.text = `$(debug-pause) Handtyped snoozed${time}`;
      status.tooltip = 'Claude Code applies changes itself. Click to resume.';
      status.command = 'handtyped.resume';
      return status.show();
    }
    const count = queue.size();
    status.command = 'handtyped.show';
    status.tooltip = 'Show the change waiting to be typed';
    status.text = `$(keyboard) ${count} ${count === 1 ? 'change' : 'changes'} to type`;
    if (count > 0) status.show();
    else status.hide();
  };
  queue.onChange(updateStatus);

  let waking: ReturnType<typeof setInterval> | undefined;
  const resume = () => {
    clearInterval(waking);
    snooze.stop();
    updateStatus();
    panel.refresh();
  };
  const startSnooze = async () => {
    const picked = await vscode.window.showQuickPick(
      [
        { label: '15 minutes', ms: 15 * MINUTE_MS },
        { label: '1 hour', ms: 60 * MINUTE_MS },
        { label: 'Until VS Code closes', ms: null },
      ],
      { title: 'Snooze Handtyped', placeHolder: 'Claude Code will apply changes itself, including any waiting now' },
    );
    if (!picked) return;
    snooze.start(picked.ms);
    panel.cancelCheck();
    queue.release(() => true);
    updateStatus();
    panel.refresh();
    clearInterval(waking);
    waking = setInterval(() => {
      if (!snooze.active()) resume();
    }, SNOOZE_CHECK_MS);
  };

  const command = (name: string, run: (argument?: unknown) => Promise<void> | void) =>
    vscode.commands.registerCommand(name, async (argument?: unknown) => {
      try {
        await run(argument);
      } catch (error) {
        void vscode.window.showErrorMessage(`Handtyped: ${(error as Error).message}`);
      }
    });
  context.subscriptions.push(
    panel,
    progress,
    overview,
    status,
    { dispose: () => closing.abort(new Error('VS Code is closing.')) },
    { dispose: () => clearInterval(waking) },
    command('handtyped.show', () => panel.open()),
    command('handtyped.enable', () => enable(context)),
    command('handtyped.disable', disable),
    command('handtyped.chooseFiles', chooseFiles),
    command('handtyped.snooze', startSnooze),
    command('handtyped.resume', resume),
    command('handtyped.progress', () => progress.open()),
    command('handtyped.overview', async (folder) => {
      const root = typeof folder === 'string' && openFolders().includes(folder) ? folder : await chooseFolder();
      if (root) overview.open(projectAt(root));
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (THEME_SETTINGS.some((key) => e.affectsConfiguration(key))) panel.recolor();
      if (!e.affectsConfiguration('handtyped')) return;
      const { exclude } = preferences();
      queue.release((change) => isExcluded(change.path, exclude));
      panel.refresh();
      void progress.refresh();
      void overview.refresh();
    }),
    vscode.window.onDidChangeActiveColorTheme(() => panel.recolor()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void server?.setFolders(openFolders())),
  );

  // Projects that are already enabled run the copy, so keep it and their settings in step with this version.
  const hook = await copyHook(context);
  for (const folder of openFolders()) await refreshSettings(settingsFile(folder), hook);
  server = await startServer({
    folders: openFolders(),
    instanceDir: path.join(os.homedir(), '.handtyped', 'instances'),
    handle: createHandler({
      queue,
      folders: openFolders,
      preferences,
      snoozed: () => snooze.active(),
    }),
  });
}

export async function deactivate(): Promise<void> {
  await server?.dispose();
}

/** The extension's own folder changes with every update; this path does not. */
async function copyHook(context: vscode.ExtensionContext): Promise<string> {
  const target = path.join(context.globalStorageUri.fsPath, HOOK_FILE);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(path.join(context.extensionPath, 'dist', HOOK_FILE), target);
  const installed: Installed = { id: context.extension.id, folder: context.extensionPath };
  await fs.writeFile(path.join(path.dirname(target), INSTALLED_FILE), JSON.stringify(installed));
  return target;
}

const settingsFile = (folder: string) => path.join(folder, '.claude', 'settings.local.json');

async function refreshSettings(file: string, hook: string): Promise<void> {
  try {
    const current = await read(file);
    if (current === null || !hasHook(current)) return;
    const updated = addHook(current, hook);
    if (updated !== current) await fs.writeFile(file, updated);
  } catch (error) {
    void vscode.window.showWarningMessage(`Handtyped: ${(error as Error).message}`);
  }
}

async function chooseFolder(): Promise<string | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) throw new Error('Open a folder first.');
  const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  return folder?.uri.fsPath;
}

async function read(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function enable(context: vscode.ExtensionContext): Promise<void> {
  const folder = await chooseFolder();
  if (!folder) return;
  const file = settingsFile(folder);
  try {
    await promisify(execFile)('node', ['--version'], { windowsHide: true });
  } catch {
    throw new Error('Node.js was not found. Install it from nodejs.org, restart VS Code, then try again.');
  }
  const updated = addHook(await read(file), await copyHook(context));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, updated);
  const showOverview = 'Show Project Overview';
  void vscode.window
    .showInformationMessage('Handtyped is on for this project. Code that Claude Code proposes will open here for you to type. New to this code? Read an overview first.', showOverview)
    .then((picked) => picked === showOverview && vscode.commands.executeCommand('handtyped.overview', folder));
}

async function chooseFiles(): Promise<void> {
  const { exclude } = preferences();
  const picked = await vscode.window.showQuickPick(
    KINDS.map((kind) => {
      const skipped = skippedPart(kind, exclude);
      const description = kind.patterns.join(' ') + (skipped && `, of which ${skipped} skipped`);
      return { label: kind.label, description, picked: isTyped(kind, exclude) };
    }),
    { canPickMany: true, title: 'Files to type', placeHolder: 'Tick the kinds of files you want to type yourself' },
  );
  if (picked) await savePreference('exclude', applyChoice(exclude, picked.map((p) => p.label)));
}

async function disable(): Promise<void> {
  const folder = await chooseFolder();
  if (!folder) return;
  const file = settingsFile(folder);
  const current = await read(file);
  if (current !== null) await fs.writeFile(file, removeHook(current));
  void vscode.window.showInformationMessage('Handtyped is off for this project. Claude Code edits files directly again.');
}
