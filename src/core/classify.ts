import type { FillIn } from './preferences.ts';
import type { DiffLine } from './types.ts';

type Rules = {
  line: string[];
  block: [open: string, close: string][];
  /** Delimiters of multi-line strings that must not be mistaken for comments. */
  strings?: string[];
  imports?: RegExp;
  /** Whole lines that look the same in nearly every file. */
  boilerplate?: RegExp;
  /** The first line of a boilerplate tag that ends on a later line. */
  openTag?: RegExp;
};

const cComments = { line: ['//'], block: [['/*', '*/']] as Rules['block'] };

const jsImports = /^import(\s+[\w$"'{*]|["'{*])/;
const htmlComments: Rules['block'] = [['<!--', '-->']];

/** Tags that set up a page. A body with attributes, and scripts and styles with content, are typed. */
const PAGE_TAG = [
  String.raw`<!doctype\b[^>]*>`, String.raw`<html\b[^>]*>`, String.raw`</?(?:html|head|body)>`, String.raw`<(?:meta|link|base)\b[^>]*>`,
  String.raw`<title>[^<]*</title>`, String.raw`<script\b[^>]*\bsrc=[^>]*>\s*</script>`,
].join('|');

const RULES: Record<string, Rules> = {
  typescript: { ...cComments, imports: jsImports, boilerplate: /^(["'])use (strict|client|server)\1;?$/ },
  python: {
    line: ['#'],
    block: [['"""', '"""'], ["'''", "'''"]],
    strings: ['"""', "'''"],
    imports: /^(import\s+\w|from\s+[\w.]+\s+import\b)/,
    boilerplate: /^if\s+__name__\s*==\s*(["'])__main__\1\s*:$/,
  },
  cpp: {
    ...cComments,
    imports: /^#\s*include\b/,
    boilerplate: /^(#\s*pragma\s+once|#\s*(ifndef|define)\s+\w+_(H|HH|HPP)_*|#\s*endif\b.*|using\s+namespace\s+std;|int\s+main\s*\([^)]*\)\s*\{?)$/,
  },
  java: { ...cComments, imports: /^(import|package)\s+\w/, boilerplate: /^(@Override|public\s+static\s+void\s+main\s*\([^)]*\)\s*\{?)$/ },
  csharp: {
    ...cComments,
    imports: /^(global\s+)?using\s+(static\s+)?[\w.]+(\s*=\s*[\w.<>]+)?;/,
    boilerplate: /^(namespace\s+[\w.]+\s*[;{]?|(public\s+)?static\s+void\s+Main\s*\([^)]*\)\s*\{?)$/,
  },
  kotlin: { ...cComments, imports: /^(import|package)\s+\w/, boilerplate: /^fun\s+main\s*\([^)]*\)\s*\{?$/ },
  go: { ...cComments, imports: /^(import|package)\b/, boilerplate: /^func\s+main\(\)\s*\{$/ },
  rust: { ...cComments, imports: /^((pub\s+)?use\s+|extern\s+crate\s)/, boilerplate: /^fn\s+main\(\)\s*\{$/ },
  swift: { ...cComments, imports: /^(@\w+\s+)?import\s+\w/ },
  // `use` without a backslash adds a trait to a class, and `#[` starts an attribute. Both are code.
  php: {
    line: ['//', '# '],
    block: cComments.block,
    imports: /^(use\s+((function|const)\s+)?\\?\w+\\|(require|include)(_once)?\b)/,
    boilerplate: /^(<\?php|\?>|declare\(strict_types=1\);|namespace\s+[\w\\]+;)$/,
  },
  ruby: { line: ['#'], block: [['=begin', '=end']], imports: /^require(_relative)?\b/, boilerplate: /^if\s+__FILE__\s*==\s*\$(0|PROGRAM_NAME)$/ },
  r: { line: ['#'], block: [], imports: /^(library|require)\(/ },
  sql: { line: ['--'], block: cComments.block },
  shell: { line: ['#'], block: [], imports: /^(source|\.)\s+\S/, boilerplate: /^set\s+-[\w -]+$/ },
  powershell: { line: ['#'], block: [['<#', '#>']], imports: /^Import-Module\b/i },
  bat: { line: ['REM ', 'rem ', '::'], block: [], boilerplate: /^@echo off$/i },
  css: { ...cComments, imports: /^@(import|use|forward)\b/, boilerplate: /^@charset\b/ },
  html: {
    line: [],
    block: htmlComments,
    boilerplate: new RegExp(String.raw`^(?:(?:${PAGE_TAG})\s*)+$`, 'i'),
    openTag: /^<(html|meta|link|base)(\s[^>]*)?$/i,
  },
  vue: {
    line: ['//'],
    block: [...htmlComments, ...cComments.block],
    imports: jsImports,
    boilerplate: /^(<template>|<\/(template|script|style)>|<(script|style)\b[^>]*>)$/,
  },
};

const EXTENSIONS: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'typescript', jsx: 'typescript', mjs: 'typescript', cjs: 'typescript',
  py: 'python', pyi: 'python',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  java: 'java', go: 'go', rs: 'rust', cs: 'csharp', kt: 'kotlin', kts: 'kotlin', swift: 'swift', php: 'php', rb: 'ruby', r: 'r', sql: 'sql',
  sh: 'shell', bash: 'shell', ps1: 'powershell', bat: 'bat',
  html: 'html', htm: 'html', vue: 'vue', svelte: 'vue', astro: 'vue',
  css: 'css', scss: 'css', sass: 'css', less: 'css',
};

export function languageOf(path: string): string {
  return EXTENSIONS[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'plaintext';
}

const MARKERS: [pattern: RegExp, open: string, close: string][] = [
  [/\.(pyi?|rb|r|sh|bash|ps1|ya?ml|toml)$|(^|\/)(Makefile|Dockerfile)$/i, '# ', ''],
  [/\.(sql|lua)$/i, '-- ', ''],
  [/\.bat$/i, 'REM ', ''],
  [/\.css$/i, '/* ', ' */'],
  [/\.(html?|vue|svelte|astro|md|xml)$/i, '<!-- ', ' -->'],
];

/** What starts and ends a comment in a file, for showing Claude's comments in the style of the code. */
export function commentMarkers(path: string): [open: string, close: string] {
  const [, open, close] = MARKERS.find(([pattern]) => pattern.test(path)) ?? [null, '// ', ''];
  return [open, close];
}

type Mode = { in: 'code' } | { in: 'comment' | 'string'; close: string } | { in: 'import'; depth: number } | { in: 'tag' };

/** The line without string contents or a trailing comment, so brackets and colons can be trusted. */
function bare(t: string, rules: Rules): string {
  const noStrings = t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\w:\/\//g, ''); // Nor the // of a web address.
  const ends = rules.line.map((p) => noStrings.indexOf(p)).filter((at) => at >= 0);
  return noStrings.slice(0, Math.min(noStrings.length, ...ends)).trim();
}

/** Markers that start a comment only at the start of a line. */
const WHOLE_LINE = ['REM ', 'rem ', '::', '=begin'];

/** Whether a marker found after `before` starts a comment, and not part of an address, a path or an expansion. */
function canStart(marker: string, before: string): boolean {
  if (WHOLE_LINE.includes(marker)) return false;
  if (marker === '//') return !/[:(]$/.test(before);
  if (marker === '/*') return !/[\w*./]$/.test(before);
  return marker.startsWith('<') || /(^|\s)$/.test(before);
}

/** Finds the comment that a line of code ends with. `close` is set when it goes on over the next lines. */
function trailingComment(text: string, rules: Rules): { at: number; close?: string } | null {
  const quoted = /(["'`])(?:\\.|(?!\1).)*\1/y;
  for (let i = 0; i < text.length; i++) {
    const starts = (marker: string) => text.startsWith(marker, i);
    if (starts('\\')) {
      i++;
      continue;
    }
    const long = rules.strings?.find(starts);
    if (long) {
      const end = text.indexOf(long, i + long.length);
      if (end < 0) return null;
      i = end + long.length - 1;
      continue;
    }
    quoted.lastIndex = i;
    if (quoted.test(text)) {
      i = quoted.lastIndex - 1;
      continue;
    }
    if (starts('`')) return null; // A string that goes on over the next lines.
    const before = text.slice(0, i);
    if (rules.line.some((p) => starts(p) && canStart(p, before))) return { at: i };
    const block = rules.block.find(([open]) => starts(open) && canStart(open, before));
    if (!block) continue;
    const [open, close] = block;
    const end = text.indexOf(close, i + open.length);
    if (end < 0) return { at: i, close };
    if (text.slice(end + close.length).trim() === '') return { at: i };
    i = end + close.length - 1;
  }
  return null;
}

const depthOf = (t: string) => (t.match(/[({]/g)?.length ?? 0) - (t.match(/[)}]/g)?.length ?? 0);

type Filled = 'comments' | 'imports' | 'boilerplate';

/** Says why a line can be filled in, if it can, and returns the mode the next line starts in. `previous` is the last line of code. */
function step(text: string, mode: Mode, rules: Rules, previous: string | undefined): { is: Filled | null; next: Mode } {
  const t = text.trim();
  const code: Mode = { in: 'code' };
  if (mode.in === 'comment' || mode.in === 'string') {
    const at = t.indexOf(mode.close);
    if (at < 0) return { is: mode.in === 'comment' ? 'comments' : null, next: mode };
    return { is: mode.in === 'comment' && at + mode.close.length === t.length ? 'comments' : null, next: code };
  }
  if (mode.in === 'import') {
    const depth = mode.depth + depthOf(bare(t, rules));
    return { is: 'imports', next: depth > 0 ? { in: 'import', depth } : code };
  }
  if (mode.in === 'tag') return { is: 'boilerplate', next: t.includes('>') ? code : mode };
  if (rules.line.some((p) => t.startsWith(p))) return { is: 'comments', next: code };
  for (const [open, close] of rules.block) {
    if (!t.startsWith(open) || (rules.strings?.includes(open) && !startsDocstring(previous))) continue;
    const at = t.indexOf(close, open.length);
    if (at < 0) return { is: 'comments', next: { in: 'comment', close } };
    return { is: at + close.length === t.length ? 'comments' : null, next: code };
  }
  if (rules.boilerplate?.test(t)) return { is: 'boilerplate', next: code };
  if (rules.openTag?.test(t)) return { is: 'boilerplate', next: { in: 'tag' } };
  if (rules.imports?.test(t)) {
    const depth = depthOf(bare(t, rules));
    return { is: 'imports', next: depth > 0 ? { in: 'import', depth } : code };
  }
  const open = rules.strings?.find((q) => t.split(q).length % 2 === 0);
  return { is: null, next: open ? { in: 'string', close: open } : code };
}

/** A triple-quoted string is documentation at the top of a file or block, and data anywhere else. */
const startsDocstring = (previous: string | undefined) => previous === undefined || previous.endsWith(':');

/** Marks what is filled in on added lines: blank lines, and comments, imports and boilerplate if `fillIn` says so. */
export function markAuto(lines: DiffLine[], languageId: string, fillIn: FillIn): DiffLine[] {
  const rules = RULES[languageId];
  let mode: Mode = { in: 'code' };
  let lastNo: number | undefined;
  let previous: string | undefined;
  return lines.map((l) => {
    if (l.kind === 'removed') return l;
    if (lastNo !== undefined && l.newNo !== undefined && l.newNo !== lastNo + 1) mode = { in: 'code' };
    lastNo = l.newNo;
    let auto = l.text.trim() === '';
    let commentAt: number | undefined;
    if (rules && !auto) {
      const result = step(l.text, mode, rules, previous);
      auto = result.is !== null && fillIn[result.is];
      if ((result.is === null || result.is === 'boilerplate') && mode.in !== 'comment') previous = bare(l.text.trim(), rules);
      const hasCode = (mode.in === 'code' || mode.in === 'import') && result.is !== 'comments';
      const comment = hasCode ? trailingComment(l.text, rules) : null;
      mode = result.next;
      if (comment?.close && mode.in === 'code') mode = { in: 'comment', close: comment.close };
      else if (comment && mode.in === 'string') mode = { in: 'code' }; // The quotes were in the comment.
      if (comment && fillIn.comments && !auto) commentAt = comment.at;
    }
    if (l.kind !== 'added') return l;
    return commentAt === undefined ? { ...l, auto } : { ...l, auto, commentAt };
  });
}
