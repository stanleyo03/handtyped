import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import type { Bands } from './core/highlight.ts';
import { OWN_SYNTAX } from './core/syntaxThemes.ts';
import { bandsOf, inkOf, type Look, pickTheme, readThemeFile, type SyntaxTheme } from './core/themeFile.ts';
import { findTheme } from './core/themes.ts';

/** Settings that decide the VS Code theme. They are written after the theme has changed on screen. */
export const THEME_SETTINGS = [
  'workbench.colorTheme', 'workbench.preferredDarkColorTheme', 'workbench.preferredLightColorTheme',
  'workbench.preferredHighContrastColorTheme', 'workbench.preferredHighContrastLightColorTheme', 'window.autoDetectColorScheme',
];

function currentLook(): Look {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light: return 'vs';
    case vscode.ColorThemeKind.HighContrast: return 'hc-black';
    case vscode.ColorThemeKind.HighContrastLight: return 'hc-light';
    default: return 'vs-dark';
  }
}

const PREFERRED: Record<Look, string> = {
  vs: 'preferredLightColorTheme', 'vs-dark': 'preferredDarkColorTheme',
  'hc-black': 'preferredHighContrastColorTheme', 'hc-light': 'preferredHighContrastLightColorTheme',
};

/** Reads the syntax colours of the VS Code theme in use from the extension that provides it. Null if that fails. */
async function readEditorTheme(look: Look): Promise<SyntaxTheme | null> {
  const workbench = vscode.workspace.getConfiguration('workbench');
  const names = [workbench.get<string>('colorTheme'), workbench.get<string>(PREFERRED[look])];
  if (vscode.workspace.getConfiguration('window').get('autoDetectColorScheme')) names.reverse();
  const themes = vscode.extensions.all.flatMap((extension) => {
    const { contributes } = extension.packageJSON as { contributes?: { themes?: unknown } };
    const list = Array.isArray(contributes?.themes) ? contributes.themes : [];
    return list.map((theme: object | null) => ({ ...theme, folder: extension.extensionPath }));
  });
  const found = pickTheme(names, themes, look);
  return found ? readThemeFile(path.join(found.folder, found.path), (file) => fs.readFile(file, 'utf8')) : null;
}

/** The syntax colours to use, with the backgrounds they are shown on. */
export async function syntaxFor(themeId: string): Promise<{ theme: SyntaxTheme | string; bands: Bands }> {
  const chosen = findTheme(themeId);
  if (chosen) {
    const { bg, ink, added, removed } = chosen.colors;
    const own = OWN_SYNTAX[chosen.syntax];
    return { theme: own ? { ...own, bg, fg: ink } : chosen.syntax, bands: { bg, added, removed } };
  }
  const look = currentLook();
  const theme = await readEditorTheme(look);
  const bands = bandsOf(theme ?? { settings: [] }, look);
  if (theme) return { theme: { ...theme, bg: bands.bg, fg: inkOf(theme, look) }, bands };
  return { theme: look === 'vs' || look === 'hc-light' ? 'light-plus' : 'dark-plus', bands };
}
