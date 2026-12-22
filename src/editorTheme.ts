import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { OWN_SYNTAX } from './core/syntaxThemes.ts';
import { readThemeFile, type SyntaxTheme } from './core/themeFile.ts';
import { findTheme } from './core/themes.ts';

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
async function readEditorTheme(): Promise<SyntaxTheme | null> {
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

/** The syntax colours to use, and the background they are shown on if that is not the theme's own. */
export async function syntaxFor(themeId: string): Promise<{ theme: SyntaxTheme | string; bg?: string }> {
  const chosen = findTheme(themeId);
  if (chosen) {
    const { bg, ink, added } = chosen.colors;
    const own = OWN_SYNTAX[chosen.syntax];
    return { theme: own ? { ...own, bg, fg: ink } : chosen.syntax, bg: added };
  }
  const { kind } = vscode.window.activeColorTheme;
  const light = kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
  return { theme: (await readEditorTheme()) ?? (light ? 'light-plus' : 'dark-plus') };
}
