import path from 'node:path';
import { hex, onTop } from './color.ts';
import type { Bands } from './highlight.ts';

export type SyntaxRule = { scope?: string | string[]; settings: { foreground?: string; fontStyle?: string } };
/** The parts of a VS Code colour theme that colour code. */
export type SyntaxTheme = { bg?: string; fg?: string; added?: string; removed?: string; settings: SyntaxRule[] };

/** What a theme is based on, in the words of `uiTheme` in an extension's package.json. */
export type Look = 'vs' | 'vs-dark' | 'hc-black' | 'hc-light';

/** What VS Code uses when a theme leaves a colour out. High contrast has no bands behind lines. */
const BASE: Record<Look, { bg: string; fg: string; added: string; removed: string }> = {
  vs: { bg: '#ffffff', fg: '#000000', added: '#9bb95533', removed: '#ff000033' },
  'vs-dark': { bg: '#1e1e1e', fg: '#bbbbbb', added: '#9bb95533', removed: '#ff000033' },
  'hc-black': { bg: '#000000', fg: '#ffffff', added: '#00000000', removed: '#00000000' },
  'hc-light': { bg: '#ffffff', fg: '#292929', added: '#00000000', removed: '#00000000' },
};

export const inkOf = (theme: SyntaxTheme | null, look: Look): string => theme?.fg ?? BASE[look].fg;

/** The backgrounds that code is shown on in a VS Code theme. */
export function bandsOf(theme: SyntaxTheme, look: Look): Bands {
  const base = BASE[look];
  const bg = theme.bg ?? base.bg;
  return { bg, added: onTop(theme.added ?? base.added, bg)!, removed: onTop(theme.removed ?? base.removed, bg)! };
}

/**
 * The first named theme that looks like what is on screen. They differ while a theme is being previewed,
 * and when high contrast follows the system.
 */
export function pickTheme<T extends object>(names: (string | undefined)[], themes: (T | null)[], look: Look): (T & { path: string }) | undefined {
  for (const name of names) {
    for (const theme of themes) {
      const { id, label, uiTheme, path: file } = (theme ?? {}) as Record<string, unknown>;
      if (name && (id ?? label) === name && uiTheme === look && typeof file === 'string') return theme as T & { path: string };
    }
  }
  return undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Theme files may hold comments and trailing commas. Strings are matched first so their contents are left alone. */
function parseLoose(text: string): unknown {
  const keepStrings = (pattern: RegExp) => (s: string) => s.replace(pattern, (m) => (m.startsWith('"') ? m : ''));
  const withoutComments = keepStrings(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g)(text.replace(/^\ufeff/, ''));
  return JSON.parse(keepStrings(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g)(withoutComments));
}

function readRule(raw: unknown): SyntaxRule[] {
  if (!isObject(raw) || !isObject(raw.settings)) return [];
  const { scope } = raw;
  const scopes = Array.isArray(scope) ? scope.filter((s) => typeof s === 'string') : scope;
  if (scopes !== undefined && typeof scopes !== 'string' && !Array.isArray(scopes)) return [];
  const foreground = hex(raw.settings.foreground);
  return foreground ? [{ scope: scopes, settings: { foreground } }] : [];
}

/** Null when the theme cannot be read or holds no colours for code, such as the older .tmTheme format. */
export async function readThemeFile(
  file: string,
  read: (file: string) => Promise<string>,
  seen: string[] = [],
): Promise<SyntaxTheme | null> {
  if (seen.includes(file)) return null;
  let raw: unknown;
  try {
    raw = parseLoose(await read(file));
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  const base =
    typeof raw.include === 'string' ? await readThemeFile(path.resolve(path.dirname(file), raw.include), read, [...seen, file]) : null;
  const colors = isObject(raw.colors) ? raw.colors : {};
  const own = Array.isArray(raw.tokenColors) ? raw.tokenColors.flatMap(readRule) : [];
  const settings = [...(base?.settings ?? []), ...own];
  if (settings.length === 0) return null;
  const band = (key: string) => (hex(colors[key]) ? (colors[key] as string) : undefined);
  return {
    bg: hex(colors['editor.background']) ?? base?.bg,
    fg: hex(colors['editor.foreground']) ?? base?.fg,
    added: band('diffEditor.insertedLineBackground') ?? base?.added,
    removed: band('diffEditor.removedLineBackground') ?? base?.removed,
    settings,
  };
}
