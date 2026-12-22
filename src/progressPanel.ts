import * as vscode from 'vscode';
import { summarize } from './core/history.ts';
import type { History } from './history.ts';
import type { FromProgress, ToProgress } from './messages.ts';
import { preferences } from './settings.ts';
import { progressHtml } from './webview/html.ts';
import { createPage } from './webviewPage.ts';

/** The page with typing speed, accuracy and streak. */
export class ProgressPanel implements vscode.Disposable {
  private readonly extensionUri: vscode.Uri;
  private readonly history: History;
  private panel: vscode.WebviewPanel | undefined;

  constructor(extensionUri: vscode.Uri, history: History) {
    this.extensionUri = extensionUri;
    this.history = history;
    history.onChange(() => void this.refresh());
  }

  open(): void {
    if (this.panel) return this.panel.reveal();
    this.panel = createPage(this.extensionUri, {
      type: 'handtyped.progress', title: 'Handtyped Progress', script: 'progress.js', html: progressHtml, preserveFocus: false,
    });
    this.panel.onDidDispose(() => (this.panel = undefined));
    this.panel.webview.onDidReceiveMessage((message: FromProgress) => (message.type === 'clear' ? this.clear() : this.refresh()));
  }

  dispose(): void {
    this.panel?.dispose();
  }

  async refresh(): Promise<void> {
    if (!this.panel) return;
    try {
      const summary = summarize(await this.history.read(), Date.now());
      await this.panel?.webview.postMessage({ type: 'summary', summary, theme: preferences().theme } satisfies ToProgress);
    } catch (error) {
      void vscode.window.showErrorMessage(`Handtyped could not read your progress: ${(error as Error).message}`);
    }
  }

  private async clear(): Promise<void> {
    const confirm = 'Clear History';
    const answer = await vscode.window.showWarningMessage(
      'Clear your typing history? This cannot be undone.', { modal: true }, confirm,
    );
    if (answer !== confirm) return;
    try {
      await this.history.clear();
    } catch (error) {
      void vscode.window.showErrorMessage(`Handtyped could not clear your progress: ${(error as Error).message}`);
    }
  }
}
