import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { addHook, hasHook, removeHook } from './core/hookConfig.ts';
import { createHandler } from './core/intake.ts';
import { applyChoice, isTyped, KINDS } from './core/kinds.ts';
import { isExcluded } from './core/paths.ts';
import { ChangeQueue } from './core/queue.ts';
import { TypingPanel } from './panel.ts';
import { type Server, startServer } from './server.ts';
import { preferences, savePreference } from './settings.ts';

const HOOK_FILE = 'typecode-hook.mjs';
let server: Server | undefined;

const openFolders = () => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const queue = new ChangeQueue();
  const panel = new TypingPanel(context.extensionUri, queue);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.command = 'typecode.show';
  status.tooltip = 'Show the change waiting to be typed';
  queue.onChange(() => {
    const count = queue.size();
    status.text = `$(keyboard) ${count} ${count === 1 ? 'change' : 'changes'} to type`;
    if (count > 0) status.show();
    else status.hide();
  });

  const command = (name: string, run: () => Promise<void> | void) =>
    vscode.commands.registerCommand(name, async () => {
      try {
        await run();
      } catch (error) {
        void vscode.window.showErrorMessage(`TypeCode: ${(error as Error).message}`);
      }
    });
  context.subscriptions.push(
    panel,
    status,
    command('typecode.show', () => panel.open()),
    command('typecode.enable', () => enable(context)),
    command('typecode.disable', disable),
    command('typecode.chooseFiles', chooseFiles),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('typecode')) return;
      const { exclude } = preferences();
      queue.release((change) => isExcluded(change.path, exclude));
      panel.refresh();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void server?.setFolders(openFolders())),
  );

  // Projects that are already enabled run the copy, so keep it and their settings in step with this version.
  const hook = await copyHook(context);
  for (const folder of openFolders()) await refreshSettings(settingsFile(folder), hook);
  server = await startServer({
    folders: openFolders(),
    instanceDir: path.join(os.homedir(), '.typecode', 'instances'),
    handle: createHandler({
      queue,
      folders: openFolders,
      preferences,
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
    void vscode.window.showWarningMessage(`TypeCode: ${(error as Error).message}`);
  }
}

async function chooseSettings(): Promise<string | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) throw new Error('Open a folder first.');
  const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  return folder && settingsFile(folder.uri.fsPath);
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
  const file = await chooseSettings();
  if (!file) return;
  try {
    await promisify(execFile)('node', ['--version'], { windowsHide: true });
  } catch {
    throw new Error('Node.js was not found. Install it from nodejs.org, restart VS Code, then try again.');
  }
  const updated = addHook(await read(file), await copyHook(context));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, updated);
  void vscode.window.showInformationMessage(
    'TypeCode is on for this project. Code that Claude Code proposes will open here for you to type.',
  );
}

async function chooseFiles(): Promise<void> {
  const { exclude } = preferences();
  const picked = await vscode.window.showQuickPick(
    KINDS.map((kind) => ({ label: kind.label, description: kind.patterns.join(' '), picked: isTyped(kind, exclude) })),
    { canPickMany: true, title: 'Files to type', placeHolder: 'Tick the kinds of files you want to type yourself' },
  );
  if (picked) await savePreference('exclude', applyChoice(exclude, picked.map((p) => p.label)));
}

async function disable(): Promise<void> {
  const file = await chooseSettings();
  if (!file) return;
  const current = await read(file);
  if (current !== null) await fs.writeFile(file, removeHook(current));
  void vscode.window.showInformationMessage('TypeCode is off for this project. Claude Code edits files directly again.');
}
