import path from 'node:path';
import * as vscode from 'vscode';
import { Project } from './project.ts';

const MAX_FOUND = 20_000;
const projects = new Map<string, Project>();

/** The project in a folder that is open in VS Code. */
export function projectAt(root: string): Project {
  let project = projects.get(root);
  if (!project) {
    project = new Project(root, async () => {
      const found = await vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*'), '**/{node_modules,.git,dist,build,out,target,vendor,venv,.venv,__pycache__}/**', MAX_FOUND);
      return found.map((uri) => path.relative(root, uri.fsPath).replaceAll('\\', '/')).sort();
    });
    projects.set(root, project);
  }
  return project;
}

/** Opens one of the project's own files beside the tab. The name comes from a page, so it is checked first. */
export async function openProjectFile(project: Project | undefined, file: string): Promise<void> {
  if (!project || !(await project.files()).includes(file)) return;
  try {
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(project.root, file)), { viewColumn: vscode.ViewColumn.Beside });
  } catch (error) {
    void vscode.window.showErrorMessage(`Handtyped could not open ${file}: ${(error as Error).message}`);
  }
}
