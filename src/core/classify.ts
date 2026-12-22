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

type Mode = { in: 'code' } | { in: 'comment' | 'string'; close: string } | { in: 'import'; depth: number };

const depthOf = (t: string) => (t.match(/[({]/g)?.length ?? 0) - (t.match(/[)}]/g)?.length ?? 0);

/** Classifies one line and returns the mode the next line starts in. */
function step(text: string, mode: Mode, rules: Rules): { auto: boolean; next: Mode } {
  const t = text.trim();
  const code: Mode = { in: 'code' };
  if (mode.in === 'comment' || mode.in === 'string') {
    const at = t.indexOf(mode.close);
    if (at < 0) return { auto: mode.in === 'comment', next: mode };
    return { auto: mode.in === 'comment' && at + mode.close.length === t.length, next: code };
  }
  if (mode.in === 'import') {
    const depth = mode.depth + depthOf(t);
    return { auto: true, next: depth > 0 ? { in: 'import', depth } : code };
  }
  if (rules.line.some((p) => t.startsWith(p))) return { auto: true, next: code };
  for (const [open, close] of rules.block) {
    if (!t.startsWith(open)) continue;
    const at = t.indexOf(close, open.length);
    if (at < 0) return { auto: true, next: { in: 'comment', close } };
    return { auto: at + close.length === t.length, next: code };
  }
  if (rules.imports.test(t)) {
    const depth = depthOf(t);
    return { auto: true, next: depth > 0 ? { in: 'import', depth } : code };
  }
  const open = rules.strings?.find((q) => t.split(q).length % 2 === 0);
  return { auto: false, next: open ? { in: 'string', close: open } : code };
}

/** Marks added lines that are boilerplate: blank lines, comments and imports. */
export function markAuto(lines: DiffLine[], languageId: string): DiffLine[] {
  const rules = RULES[languageId];
  let mode: Mode = { in: 'code' };
  let lastNo: number | undefined;
  return lines.map((l) => {
    if (l.kind === 'removed') return l;
    if (lastNo !== undefined && l.newNo !== undefined && l.newNo !== lastNo + 1) mode = { in: 'code' };
    lastNo = l.newNo;
    let auto = l.text.trim() === '';
    if (rules && !auto) {
      const result = step(l.text, mode, rules);
      auto = result.auto;
      mode = result.next;
    }
    return l.kind === 'added' ? { ...l, auto } : l;
  });
}
