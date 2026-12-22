import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { askClaude, buildPrompt } from './core/explain.ts';
import { findWord, plainHover } from './core/hover.ts';
import type { ChangeQueue } from './core/queue.ts';
import { start } from './core/typing.ts';
import type { Change, TypingState } from './core/types.ts';
import type { FromWebview, ToWebview } from './messages.ts';
import { pageHtml } from './webview/html.ts';

const EXPLAIN_TIMEOUT_MS = 60_000;

/** Shows the change at the front of the queue. Closing the tab keeps the change and what was typed. */
export class TypingPanel implements vscode.Disposable {
  private readonly extensionUri: vscode.Uri;
  private readonly queue: ChangeQueue;
  private panel: vscode.WebviewPanel | undefined;
  private progress: { id: string; state: TypingState } | undefined;
  private explaining: AbortController | undefined;
  private shownId: string | undefined;

  constructor(extensionUri: vscode.Uri, queue: ChangeQueue) {
    this.extensionUri = extensionUri;
    this.queue = queue;
    queue.onChange(() => this.refresh());
  }

  /** Opens the tab and moves the keyboard to it. */
  open(preserveFocus = false): void {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      return;
    }
    const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
    const panel = vscode.window.createWebviewPanel(
      'typecode',
      'TypeCode',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus },
      { enableScripts: true, localResourceRoots: [dist] },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.explaining?.abort();
    });
    panel.webview.onDidReceiveMessage((message: FromWebview) => this.receive(message));
    panel.webview.html = pageHtml({
      script: String(panel.webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'))),
      style: String(panel.webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css'))),
      cspSource: panel.webview.cspSource,
      nonce: randomBytes(16).toString('hex'),
    });
  }

  dispose(): void {
    this.panel?.dispose();
  }

  private refresh(): void {
    const id = this.queue.current()?.id;
    if (id !== this.shownId) {
      this.shownId = id;
      this.explaining?.abort();
      if (id) this.open(true); // Do not take the keyboard from whatever the user is typing in.
    }
    this.sendCurrent();
  }

  private sendCurrent(): void {
    const change = this.queue.current();
    if (!change) return this.send({ type: 'empty' });
    if (this.progress?.id !== change.id) this.progress = { id: change.id, state: start() };
    this.send({
      type: 'show',
      change,
      state: this.progress.state,
      waiting: this.queue.size() - 1,
      minAccuracy: vscode.workspace.getConfiguration('typecode').get('minAccuracy', 90),
    });
  }

  private send(message: ToWebview): void {
    void this.panel?.webview.postMessage(message);
  }

  private receive(message: FromWebview): void {
    const current = this.queue.current();
    if (message.type === 'ready') return this.sendCurrent();
    if (message.id !== current?.id) return; // About a change that has since gone.
    if (message.type === 'progress') this.progress = { id: message.id, state: message.state };
    else if (message.type === 'complete') this.queue.complete(message.id);
    else if (message.type === 'reject') this.queue.reject(message.id, message.reason);
    else void this.explain(current, message);
  }

  private async explain(change: Change, { requestId, line, text }: Extract<FromWebview, { type: 'explain' }>): Promise<void> {
    this.explaining?.abort();
    const { signal } = (this.explaining = new AbortController());
    void hoverFor(change, text).then((found) => {
      if (found && !signal.aborted) this.send({ type: 'explanation', requestId, source: 'hover', text: found });
    });
    const config = vscode.workspace.getConfiguration('typecode');
    let answer: { text: string; error?: boolean };
    try {
      const explanation = await askClaude(buildPrompt(change, line, text), {
        command: config.get('claudePath', 'claude'),
        model: config.get('explainModel', 'haiku'),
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
