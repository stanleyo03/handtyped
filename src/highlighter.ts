import { createHighlighterCore, type HighlighterCore, type LanguageInput, type ThemeRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { hex } from './core/color.ts';
import { type ColoredFile, type ColoredLine, syntaxLanguage } from './core/highlight.ts';
import type { SyntaxTheme } from './core/themeFile.ts';

// Built into its own file and loaded on first use, because the grammars are large.

const LANGUAGES: Record<string, LanguageInput> = {
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  sass: () => import('shiki/langs/sass.mjs'),
  less: () => import('shiki/langs/less.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  astro: () => import('shiki/langs/astro.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  r: () => import('shiki/langs/r.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  bat: () => import('shiki/langs/bat.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
};

const THEMES: Record<string, () => Promise<{ default: ThemeRegistration }>> = {
  dracula: () => import('shiki/themes/dracula.mjs'),
  nord: () => import('shiki/themes/nord.mjs'),
  'gruvbox-dark-medium': () => import('shiki/themes/gruvbox-dark-medium.mjs'),
  'solarized-light': () => import('shiki/themes/solarized-light.mjs'),
  'catppuccin-latte': () => import('shiki/themes/catppuccin-latte.mjs'),
  'dark-plus': () => import('shiki/themes/dark-plus.mjs'),
  'light-plus': () => import('shiki/themes/light-plus.mjs'),
};

function loadBuiltIn(name: string): Promise<{ default: ThemeRegistration }> {
  const load = THEMES[name];
  if (!load) throw new Error(`There is no theme called ${name}.`);
  return load();
}

const MAX_LINES = 5000;
const MAX_LENGTH = 500_000;
const MAX_LINE_LENGTH = 2000;

let highlighter: Promise<HighlighterCore> | undefined;
/** Themes read from files have no name of their own that is sure to be unique. */
const names = new Map<string, string>();

async function loadTheme(shiki: HighlighterCore, theme: SyntaxTheme | string): Promise<string> {
  if (typeof theme === 'string') {
    if (!shiki.getLoadedThemes().includes(theme)) await shiki.loadTheme((await loadBuiltIn(theme)).default);
    return theme;
  }
  const key = JSON.stringify(theme);
  let name = names.get(key);
  if (!name) {
    name = `file-${names.size}`;
    const { bg, fg, settings } = theme;
    await shiki.loadTheme({ name, bg, fg, settings: [{ settings: { background: bg, foreground: fg } }, ...settings] });
    names.set(key, name);
  }
  return name;
}

/** Null when the file is shown without syntax colours. `theme` is the content of a theme or the name of a built-in one. */
export async function highlight(
  { before, after }: { before: string; after: string },
  path: string,
  theme: SyntaxTheme | string,
): Promise<(ColoredFile & { fg: string }) | null> {
  const lang = syntaxLanguage(path);
  const tooLarge = (code: string) => code.length > MAX_LENGTH || code.split('\n').length > MAX_LINES;
  if (!lang || tooLarge(before) || tooLarge(after)) return null;
  // Forgiving, so that a rule JavaScript cannot express is skipped instead of losing every colour.
  highlighter ??= createHighlighterCore({ engine: createJavaScriptRegexEngine({ forgiving: true }) });
  const shiki = await highlighter;
  await shiki.loadLanguage(LANGUAGES[lang]!);
  const name = await loadTheme(shiki, theme);
  const plain = hex(shiki.getTheme(name).fg) ?? '#808080';
  const color = (code: string): ColoredLine[] =>
    shiki
      .codeToTokensBase(code, { lang, theme: name, tokenizeMaxLineLength: MAX_LINE_LENGTH })
      .map((line) => line.map((token) => [token.content.length, hex(token.color) ?? plain]));
  return { before: color(before), after: color(after), fg: plain };
}
