import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { PageOptions } from './webview/html.ts';

type Page = { type: string; title: string; script: string; html(options: PageOptions): string; preserveFocus: boolean };

/** Opens a tab showing one of the extension's own pages. */
export function createPage(extensionUri: vscode.Uri, { type, title, script, html, preserveFocus }: Page): vscode.WebviewPanel {
  const dist = vscode.Uri.joinPath(extensionUri, 'dist');
  const panel = vscode.window.createWebviewPanel(
    type,
    title,
    { viewColumn: vscode.ViewColumn.Active, preserveFocus },
    { enableScripts: true, localResourceRoots: [dist] },
  );
  const uri = (file: string) => String(panel.webview.asWebviewUri(vscode.Uri.joinPath(dist, file)));
  panel.webview.html = html({
    script: uri(script), style: uri('webview.css'), cspSource: panel.webview.cspSource, nonce: randomBytes(16).toString('hex'),
  });
  return panel;
}
