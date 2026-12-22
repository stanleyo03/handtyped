import type { FillIn } from './preferences.ts';
import type { DiffLine } from './types.ts';

type Rules = {
  line: string[];
  block: [open: string, close: string][];
  /** Delimiters of multi-line strings that must not be mistaken for comments. */
  strings?: string[];
  imports: RegExp;
};

const cComments = { line: ['//'], block: [['/*', '*/']] as Rules['block'] };

const RULES: Record<string, Rules> = {
  typescript: { ...cComments, imports: /^import(\s+[\w$"'{*]|["'{*])/ },
  python: {
    line: ['#'],
    block: [['"""', '"""'], ["'''", "'''"]],
    strings: ['"""', "'''"],
    imports: /^(import\s+\w|from\s+[\w.]+\s+import\b)/,
  },
  cpp: { ...cComments, imports: /^#\s*include\b/ },
  java: { ...cComments, imports: /^(import|package)\s+\w/ },
  go: { ...cComments, imports: /^(import|package)\b/ },
  rust: { ...cComments, imports: /^((pub\s+)?use\s+|extern\s+crate\s)/ },
};

const EXTENSIONS: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'typescript', jsx: 'typescript', mjs: 'typescript', cjs: 'typescript',
  py: 'python', pyi: 'python',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  java: 'java', go: 'go', rs: 'rust',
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

type Mode = { in: 'code' } | { in: 'comment' | 'string'; close: string } | { in: 'import'; depth: number };

/** The line without string contents or a trailing comment, so brackets and colons can be trusted. */
function bare(t: string, rules: Rules): string {
  const noStrings = t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
  const ends = rules.line.map((p) => noStrings.indexOf(p)).filter((at) => at >= 0);
  return noStrings.slice(0, Math.min(noStrings.length, ...ends)).trim();
}

const depthOf = (t: string) => (t.match(/[({]/g)?.length ?? 0) - (t.match(/[)}]/g)?.length ?? 0);

type Boilerplate = 'comment' | 'import';

/** Says what kind of boilerplate a line is, if any, and returns the mode the next line starts in. `previous` is the last line of code. */
function step(text: string, mode: Mode, rules: Rules, previous: string | undefined): { is: Boilerplate | null; next: Mode } {
  const t = text.trim();
  const code: Mode = { in: 'code' };
  if (mode.in === 'comment' || mode.in === 'string') {
    const at = t.indexOf(mode.close);
    if (at < 0) return { is: mode.in === 'comment' ? 'comment' : null, next: mode };
    return { is: mode.in === 'comment' && at + mode.close.length === t.length ? 'comment' : null, next: code };
  }
  if (mode.in === 'import') {
    const depth = mode.depth + depthOf(bare(t, rules));
    return { is: 'import', next: depth > 0 ? { in: 'import', depth } : code };
  }
  if (rules.line.some((p) => t.startsWith(p))) return { is: 'comment', next: code };
  for (const [open, close] of rules.block) {
    if (!t.startsWith(open) || (rules.strings?.includes(open) && !startsDocstring(previous))) continue;
    const at = t.indexOf(close, open.length);
    if (at < 0) return { is: 'comment', next: { in: 'comment', close } };
    return { is: at + close.length === t.length ? 'comment' : null, next: code };
  }
  if (rules.imports.test(t)) {
    const depth = depthOf(bare(t, rules));
    return { is: 'import', next: depth > 0 ? { in: 'import', depth } : code };
  }
  const open = rules.strings?.find((q) => t.split(q).length % 2 === 0);
  return { is: null, next: open ? { in: 'string', close: open } : code };
}

/** A triple-quoted string is documentation at the top of a file or block, and data anywhere else. */
const startsDocstring = (previous: string | undefined) => previous === undefined || previous.endsWith(':');

/** Marks added lines that are filled in: blank lines, and comments and imports if `fillIn` says so. */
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
    if (rules && !auto) {
      const result = step(l.text, mode, rules, previous);
      auto = result.is !== null && fillIn[result.is === 'import' ? 'imports' : 'comments'];
      if (result.is === null && mode.in !== 'comment') previous = bare(l.text.trim(), rules);
      mode = result.next;
    }
    return l.kind === 'added' ? { ...l, auto } : l;
  });
}
