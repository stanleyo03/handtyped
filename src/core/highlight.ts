import { shades } from './color.ts';
import type { DiffLine } from './types.ts';

/** One line's colours from left to right, as lengths of text. */
export type ColoredLine = [length: number, color: string][];
export type ColoredFile = { before: ColoredLine[]; after: ColoredLine[] };
/** The colours behind unchanged, added and removed lines. */
export type Bands = { bg: string; added: string; removed: string };
/** A length of text, its colour once typed, and its colour before that. */
export type ShadedLine = [length: number, typed: string, ghost: string][];

const LANGUAGES: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  py: 'python', pyi: 'python', html: 'html', htm: 'html', css: 'css', scss: 'scss', sass: 'sass', less: 'less',
  vue: 'vue', svelte: 'svelte', astro: 'astro', c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', cs: 'csharp',
  java: 'java', kt: 'kotlin', kts: 'kotlin', go: 'go', rs: 'rust', swift: 'swift', php: 'php', rb: 'ruby', r: 'r', sql: 'sql',
  sh: 'shellscript', bash: 'shellscript', ps1: 'powershell', bat: 'bat', md: 'markdown', json: 'json', yml: 'yaml', yaml: 'yaml',
};

/** The grammar for a file, or null if it is shown without syntax colours. */
export function syntaxLanguage(path: string): string | null {
  return LANGUAGES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? null;
}

/** Picks out the colours of the lines on show, and adds the faded colour each has before it is typed. */
export function shadeLines(lines: DiffLine[], { before, after }: ColoredFile, bands: Bands): ShadedLine[] {
  const known = new Map<string, [string, string]>();
  const shade = (color: string, back: string) => {
    const key = color + back;
    const pair = known.get(key) ?? shades(color, back);
    known.set(key, pair);
    return pair;
  };
  return lines.map(({ kind, text, oldNo, newNo }) => {
    const colored = (kind === 'removed' ? before[oldNo! - 1] : after[newNo! - 1]) ?? [];
    const back = kind === 'context' ? bands.bg : bands[kind];
    const length = colored.reduce((n, [part]) => n + part, 0);
    return length === text.length ? colored.map(([part, color]) => [part, ...shade(color, back)]) : [];
  });
}
