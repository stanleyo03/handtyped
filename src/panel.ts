import path from 'node:path';
import * as vscode from 'vscode';
import { Briefer } from './briefer.ts';
import { buildCheckPrompt, type Check, parseCheck } from './core/check.ts';
import { CommentStore } from './core/comments.ts';
import { askClaude, buildPrompt } from './core/explain.ts';
import { findWord, plainHover } from './core/hover.ts';
import type { Entry } from './core/history.ts';
import { kindOf, skipPattern } from './core/kinds.ts';
import type { ChangeQueue } from './core/queue.ts';
import { type ShadedLine, shadeLines } from './core/highlight.ts';
import type { Snooze } from './core/snooze.ts';
import { correctKeys, start, stats, targets, typableLines } from './core/typing.ts';
import type { Change, TypingState } from './core/types.ts';
import { syntaxFor } from './editorTheme.ts';
import { HighlightClient } from './highlightClient.ts';
import type { FromWebview, ToWebview } from './messages.ts';
import type { Overviews } from './overviews.ts';
import { openProjectFile, projectAt } from './projects.ts';
import { claudeProgram, preferences, savePreference } from './settings.ts';
import { pageHtml } from './webview/html.ts';
import { createPage } from './webviewPage.ts';

const EXPLAIN_TIMEOUT_MS = 60_000;
const COMMENTS_TIMEOUT_MS = 120_000;
const CHECK_TIMEOUT_MS = 120_000;
const BRIEFING_TIMEOUT_MS = 120_000;
const SNOOZED = 'Handtyped is snoozed, so Claude Code applies changes itself. Click the status bar to resume.';
/** Shorter changes rarely hold anything worth asking about. */
const CHECK_LINES = 3;

export type PanelOptions = { extensionUri: vscode.Uri; queue: ChangeQueue; snooze: Snooze; overviews: Overviews; record(entry: Entry): void };

/** A question being written for a change, or ready for when it is finished. */
type Question = { id: string; abort: AbortController; check?: Check | null };

/** Shows the change at the front of the queue. Closing the tab keeps the change and what was typed. */
export class TypingPanel implements vscode.Disposable {
  private readonly extensionUri: vscode.Uri;
  private readonly queue: ChangeQueue;
  private readonly snooze: Snooze;
  private readonly record: (entry: Entry) => void;
  private panel: vscode.WebviewPanel | undefined;
  private progress: { id: string; state: TypingState } | undefined;
  private readonly highlighter: HighlightClient;
  private colors: { key: string; lines: Promise<ShadedLine[]> } | undefined;
  private explaining: AbortController | undefined;
  private readonly comments = new CommentStore((prompt, signal) =>
    askClaude(prompt, { ...claudeProgram(), signal, timeoutMs: COMMENTS_TIMEOUT_MS }),
  );
  private readonly briefer: Briefer;
  /** The change and level whose comments failed. Asked for again only when the user says so. */
  private failedComments: string | undefined;
  private shownId: string | undefined;
  private question: Question | undefined;
  /** The last change that was typed to the end. Its question may still arrive if nothing follows. */
  private finished: string | undefined;
  /** The question on screen. The next change waits until it is answered, skipped or closed. */
  private asking: { id: string; check: Check; answered?: boolean } | undefined;

  constructor({ extensionUri, queue, snooze, overviews, record }: PanelOptions) {
    this.extensionUri = extensionUri;
    this.queue = queue;
    this.snooze = snooze;
    this.record = record;
    this.highlighter = new HighlightClient(path.join(extensionUri.fsPath, 'dist', 'highlighter.cjs'));
    this.briefer = new Briefer({
      ask: (prompt, signal) => askClaude(prompt, { ...claudeProgram(), signal, timeoutMs: BRIEFING_TIMEOUT_MS }),
      projectAt,
      overviews,
      onUpdate: (state) => {
        if (!this.asking) this.send({ type: 'briefing', state });
      },
    });
    queue.onChange(() => this.refresh());
  }

  /** Opens the tab and moves the keyboard to it. */
  open(preserveFocus = false): void {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      return;
    }
    const panel = createPage(this.extensionUri, { type: 'handtyped', title: 'Handtyped', script: 'webview.js', html: pageHtml, preserveFocus });
    this.panel = panel;
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.explaining?.abort();
      this.asking = undefined;
    });
    panel.webview.onDidReceiveMessage((message: FromWebview) => this.receive(message));
  }

  dispose(): void {
    this.comments.forget();
    this.briefer.forget();
    this.question?.abort.abort();
    this.highlighter.dispose();
    this.panel?.dispose();
  }

  /** Shows the current change with the latest settings. */
  refresh(): void {
    const id = this.queue.current()?.id;
    if (id !== this.shownId) {
      this.shownId = id;
      this.explaining?.abort();
      this.comments.forget();
      this.briefer.forget();
      if (id !== undefined || this.question?.id !== this.finished) this.dropQuestion();
      if (id) this.open(true); // Do not take the keyboard from whatever the user is typing in.
    }
    this.sendCurrent();
  }

  /** Drops any question, on screen or on its way. */
  cancelCheck(): void {
    this.asking = undefined;
    this.dropQuestion();
  }

  private dropQuestion(): void {
    this.question?.abort.abort();
    this.question = undefined;
  }

  private sendCurrent(): void {
    this.send({ type: 'theme', theme: preferences().theme });
    if (this.asking) return this.send({ type: 'check', id: this.asking.id, check: this.asking.check });
    const change = this.queue.current();
    if (!change) return this.send({ type: 'empty', note: this.snooze.active() ? SNOOZED : undefined });
    if (this.progress?.id !== change.id) this.progress = { id: change.id, state: start() };
    const { minAccuracy, comments, onMistake, tabCompletion, briefing } = preferences();
    this.send({
      type: 'show',
      change: { ...change, source: undefined, folder: undefined, requests: undefined },
      state: this.progress.state,
      waiting: this.queue.size() - 1,
      preferences: { minAccuracy, comments, onMistake, tabCompletion, briefing },
    });
    this.sendBriefing(change);
    void this.sendColors(change);
    void this.sendComments(change);
  }

  private sendBriefing(change: Change): void {
    if (!preferences().briefing) return this.briefer.forget();
    if (!this.panel || targets(change.lines, change.filled).length === 0) return;
    const state = this.briefer.show(change);
    if (state) this.send({ type: 'briefing', state });
  }

  /** For when the VS Code theme changes. */
  recolor(): void {
    this.colors = undefined;
    const change = this.queue.current();
    if (change && !this.asking) void this.sendColors(change);
  }

  /** Colours follow the change, so that it shows at once. Without them it is still readable. */
  private async sendColors(change: Change): Promise<void> {
    if (!this.panel) return;
    const { theme, syntaxHighlighting } = preferences();
    const key = `${change.id} ${theme} ${syntaxHighlighting}`;
    if (this.colors?.key !== key) {
      this.colors = { key, lines: syntaxHighlighting ? this.colorChange(change, theme).catch(() => []) : Promise.resolve([]) };
    }
    const wanted = this.colors;
    const lines = await wanted.lines;
    if (this.colors === wanted && this.queue.current()?.id === change.id) this.send({ type: 'colors', id: change.id, lines });
  }

  private async colorChange(change: Change, themeId: string): Promise<ShadedLine[]> {
    if (!change.source) return [];
    const { theme, bands } = await syntaxFor(themeId);
    const { before, after } = change.source;
    const needed = { before: change.lines.some((l) => l.kind === 'removed') ? before : '', after };
    const colored = await this.highlighter.highlight(needed, change.path, theme);
    return colored ? shadeLines(change.lines, colored, bands) : [];
  }

  private async sendComments(change: Change): Promise<void> {
    const level = preferences().comments;
    if (!this.panel || level === 'none' || targets(change.lines, change.filled).length === 0) return;
    const { id } = change;
    const request = `${id} ${level}`;
    if (this.failedComments === request) return this.send({ type: 'comments', id, level, status: 'failed', comments: [] });
    this.send({ type: 'comments', id, level, status: 'loading', comments: [] });
    let result: Pick<Extract<ToWebview, { type: 'comments' }>, 'status' | 'comments'>;
    try {
      result = { status: 'ready', comments: await this.comments.get(change, level) };
    } catch {
      if (this.queue.current()?.id === id) this.failedComments = request;
      result = { status: 'failed', comments: [] };
    }
    // The change may have been finished, or the level switched, in the meantime.
    if (this.queue.current()?.id === id && preferences().comments === level) this.send({ type: 'comments', id, level, ...result });
  }

  /** Has a question written while the user types, so that it is ready when they finish. */
  private async prepareCheck(change: Change): Promise<void> {
    if (this.question || !preferences().quickCheck || typableLines(change.lines, change.filled).length < CHECK_LINES) return;
    const question: Question = { id: change.id, abort: new AbortController() };
    this.question = question;
    try {
      const { signal } = question.abort;
      question.check = parseCheck(await askClaude(buildCheckPrompt(change), { ...claudeProgram(), signal, timeoutMs: CHECK_TIMEOUT_MS }));
    } catch {
      question.check = null; // A question is a bonus, so do without it.
    }
    // The change was finished first. Ask only if nothing else has come up since.
    if (this.finished === question.id && this.question === question && this.panel && !this.queue.current()) {
      this.ask(question);
      this.sendCurrent();
    }
  }

  private ask({ id, check }: Question): void {
    this.question = undefined;
    if (check && preferences().quickCheck) this.asking = { id, check };
  }

  private complete(change: Change, state: TypingState): void {
    const goal = targets(change.lines, change.filled);
    if (goal.length > 0) {
      this.record({
        type: 'typed',
        at: Date.now(),
        language: kindOf(change.path),
        lines: typableLines(change.lines, change.filled).length,
        chars: correctKeys(goal, state),
        activeMs: state.activeMs,
        accuracy: stats(goal, state).accuracy,
      });
    }
    this.finished = change.id;
    if (this.question?.check !== undefined) this.ask(this.question);
    this.queue.complete(change.id);
  }

  private async save(saving: Promise<void>): Promise<void> {
    try {
      await saving;
    } catch (error) {
      void vscode.window.showErrorMessage(`Handtyped could not save this setting: ${(error as Error).message}`);
      this.sendCurrent(); // Puts the tab's controls back to what is really set.
    }
  }

  /** Changes that match the new exclude list are released where settings changes are handled. */
  private async skipKind(change: Change): Promise<void> {
    const { pattern, label } = skipPattern(change.path);
    await savePreference('exclude', [...preferences().exclude, pattern]);
    const undo = await vscode.window.showInformationMessage(
      `You will not be asked to type ${label} any more. To change this, run Handtyped: Choose Files to Type.`,
      'Undo',
    );
    if (undo) await savePreference('exclude', preferences().exclude.filter((p) => p !== pattern));
  }

  private send(message: ToWebview): void {
    void this.panel?.webview.postMessage(message);
  }

  private receive(message: FromWebview): void {
    const current = this.queue.current();
    if (message.type === 'ready') {
      if (this.asking?.answered) this.asking = undefined; // The tab was hidden after the answer was given.
      return this.sendCurrent();
    }
    if (message.type === 'snooze' || message.type === 'openProgress') {
      void vscode.commands.executeCommand(message.type === 'snooze' ? 'handtyped.snooze' : 'handtyped.progress');
      return;
    }
    if (message.type === 'setTheme') {
      void this.save(savePreference('theme', message.theme));
      return;
    }
    if (message.type === 'checkAnswered') {
      if (message.id !== this.asking?.id || this.asking.answered) return;
      this.asking.answered = true;
      this.record({ type: 'check', at: Date.now(), correct: message.correct });
      return;
    }
    if (message.type === 'checkDone') {
      if (message.id !== this.asking?.id) return;
      this.asking = undefined;
      return this.sendCurrent();
    }
    if (message.type === 'openSettings') {
      void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:stanleyo03.handtyped');
      return;
    }
    if (message.type === 'setComments') {
      void this.save(savePreference('comments', message.level));
      return;
    }
    if (message.type === 'openFile') return void openProjectFile(this.briefer.project(), message.path);
    if (message.type === 'openOverview') return void vscode.commands.executeCommand('handtyped.overview', current?.folder);
    if (message.id !== current?.id) return; // About a change that has since gone.
    if (message.type === 'progress') {
      this.progress = { id: message.id, state: message.state };
      if (message.state.typed.length > 0) void this.prepareCheck(current);
    } else if (message.type === 'complete') this.complete(current, message.state);
    else if (message.type === 'skipKind') void this.save(this.skipKind(current));
    else if (message.type === 'retryComments') {
      this.failedComments = undefined;
      void this.sendComments(current);
    }
    else if (message.type === 'retryBriefing') this.briefer.retry(message.id);
    else if (message.type === 'reject') this.queue.reject(message.id, message.reason);
    else void this.explain(current, message);
  }

  private async explain(change: Change, { requestId, line, text }: Extract<FromWebview, { type: 'explain' }>): Promise<void> {
    this.explaining?.abort();
    const { signal } = (this.explaining = new AbortController());
    void hoverFor(change, text).then((found) => {
      if (found && !signal.aborted) this.send({ type: 'explanation', requestId, source: 'hover', text: found });
    });
    let answer: { text: string; error?: boolean };
    try {
      const explanation = await askClaude(buildPrompt(change, line, text, this.briefer.about(change.id)), {
        ...claudeProgram(),
        signal,
        timeoutMs: EXPLAIN_TIMEOUT_MS,
      });
      answer = { text: explanation };
    } catch (error) {
      answer = { text: (error as Error).message, error: true };
    }
    if (!signal.aborted) this.send({ type: 'explanation', requestId, source: 'claude', ...answer });
  }
}

/** What the editor shows on hover, for names already used in the file as it is on disk. */
async function hoverFor(change: Change, text: string): Promise<string> {
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    try {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder.uri, change.path));
      const at = findWord(document.getText(), text);
      if (at < 0) continue;
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
        'vscode.executeHoverProvider',
        document.uri,
        document.positionAt(at),
      );
      return plainHover(hovers.flatMap((h) => h.contents).map((c) => (typeof c === 'string' ? c : c.value)));
    } catch {
      // New files are not on disk yet; Claude's explanation still arrives.
    }
  }
  return '';
}
