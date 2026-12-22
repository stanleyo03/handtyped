import path from 'node:path';
import { hex } from './color.ts';

export type SyntaxRule = { scope?: string | string[]; settings: { foreground?: string; fontStyle?: string } };
/** The parts of a VS Code colour theme that colour code. */
export type SyntaxTheme = { bg?: string; fg?: string; settings: SyntaxRule[] };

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
  return { bg: hex(colors['editor.background']) ?? base?.bg, fg: hex(colors['editor.foreground']) ?? base?.fg, settings };
}
