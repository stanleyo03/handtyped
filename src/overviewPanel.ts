import path from 'node:path';
import * as vscode from 'vscode';
import type { FromOverview, ToOverview } from './messages.ts';
import type { Overviews } from './overviews.ts';
import type { Project } from './project.ts';
import { openProjectFile } from './projects.ts';
import { preferences } from './settings.ts';
import { overviewHtml } from './webview/html.ts';
import { createPage } from './webviewPage.ts';

/** The page that introduces a project. */
export class OverviewPanel implements vscode.Disposable {
  private readonly extensionUri: vscode.Uri;
  private readonly overviews: Overviews;
  private panel: vscode.WebviewPanel | undefined;
  private project: Project | undefined;
  private error: string | undefined;

  constructor(extensionUri: vscode.Uri, overviews: Overviews) {
    this.extensionUri = extensionUri;
    this.overviews = overviews;
  }

  /** Shows the overview of a project, and writes it if there is none. */
  open(project: Project): void {
    this.project = project;
    this.error = undefined;
    if (this.panel) this.panel.reveal();
    else {
      this.panel = createPage(this.extensionUri, {
        type: 'handtyped.overview', title: 'Project Overview', script: 'overview.js', html: overviewHtml, preserveFocus: false,
      });
      this.panel.onDidDispose(() => (this.panel = undefined));
      this.panel.webview.onDidReceiveMessage((message: FromOverview) => {
        if (message.type === 'openFile') void openProjectFile(this.project, message.path);
        else if (message.type === 'rewrite') void this.write();
        else void this.refresh();
      });
    }
    void this.start(project);
  }

  dispose(): void {
    this.panel?.dispose();
  }

  async refresh(): Promise<void> {
    const { project } = this;
    if (!this.panel || !project) return;
    const overview = await this.overviews.saved(project);
    if (project !== this.project) return;
    const files = overview ? await project.files() : [];
    await this.panel?.webview.postMessage({
      type: 'overview', name: path.basename(project.root), overview, writing: this.overviews.isWriting(project), error: this.error, theme: preferences().theme,
      folders: overview ? overview.parts.flatMap((p) => p.paths).filter((p) => !files.includes(p)) : [],
    } satisfies ToOverview);
  }

  private async start(project: Project): Promise<void> {
    if (!(await this.overviews.saved(project)) && project === this.project) await this.write();
    else await this.refresh();
  }

  private async write(): Promise<void> {
    const { project } = this;
    if (!project) return;
    this.error = undefined;
    const work = this.overviews.write(project);
    void this.refresh();
    let error: string | undefined;
    try {
      await work;
    } catch (cause) {
      error = (cause as Error).message;
    }
    if (project === this.project) {
      this.error = error;
      await this.refresh();
    }
  }
}
