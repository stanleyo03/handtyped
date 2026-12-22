import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { readThemeFile, type SyntaxTheme } from './core/themeFile.ts';

type Contributed = { id?: string; label?: string; path?: string };

/** The setting that names the theme in use. VS Code can switch between two when it follows the system. */
function themeName(): string | undefined {
  const { kind } = vscode.window.activeColorTheme;
  const get = (key: string) => vscode.workspace.getConfiguration().get<string>(key);
  const contrast = kind === vscode.ColorThemeKind.HighContrast || kind === vscode.ColorThemeKind.HighContrastLight;
  if (contrast && vscode.workspace.getConfiguration('window').get('autoDetectHighContrast')) {
    return get(`workbench.preferredHighContrast${kind === vscode.ColorThemeKind.HighContrast ? '' : 'Light'}ColorTheme`);
  }
  if (vscode.workspace.getConfiguration('window').get('autoDetectColorScheme')) {
    return get(`workbench.preferred${kind === vscode.ColorThemeKind.Light ? 'Light' : 'Dark'}ColorTheme`);
  }
  return get('workbench.colorTheme');
}

/** Reads the syntax colours of the VS Code theme in use from the extension that provides it. Null if that fails. */
export async function readEditorTheme(): Promise<SyntaxTheme | null> {
  const name = themeName();
  for (const extension of vscode.extensions.all) {
    const { contributes } = extension.packageJSON as { contributes?: { themes?: unknown } };
    const themes = Array.isArray(contributes?.themes) ? (contributes.themes as Contributed[]) : [];
    const found = themes.find((t) => (t?.id ?? t?.label) === name);
    if (typeof found?.path === 'string') {
      return readThemeFile(path.join(extension.extensionPath, found.path), (file) => fs.readFile(file, 'utf8'));
    }
  }
  return null;
}
