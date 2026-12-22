import type { DiffLine } from './types.ts';

export type ToolCall =
  | { tool: 'Edit'; path: string; oldString: string; newString: string; replaceAll: boolean }
  | { tool: 'Write'; path: string; content: string };

export type HookInput = { call: ToolCall; sessionId: string; cwd: string };

const CONTEXT_LINES = 3;
/** Above this many LCS cells, treat the changed region as fully rewritten. */
const MAX_CELLS = 25_000_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export type ShellInput = { tool: 'Bash' | 'PowerShell'; command: string; cwd: string };

/** Null when this is not a well-formed shell command. */
export function parseShellInput(raw: unknown): ShellInput | null {
  if (!isObject(raw) || !isObject(raw.tool_input) || typeof raw.cwd !== 'string') return null;
  const { tool_name: tool, cwd } = raw;
  const { command } = raw.tool_input;
  return (tool === 'Bash' || tool === 'PowerShell') && typeof command === 'string' ? { tool, command, cwd } : null;
}

/** Validates what Claude Code sent. Null means malformed, or a tool Handtyped does not handle. */
export function parseHookInput(raw: unknown): HookInput | null {
  if (!isObject(raw) || !isObject(raw.tool_input)) return null;
  const { session_id: sessionId, cwd, tool_name: tool } = raw;
  const { file_path: path, content, old_string: oldString, new_string: newString } = raw.tool_input;
  if (typeof sessionId !== 'string' || typeof cwd !== 'string' || typeof path !== 'string') return null;
  if (tool === 'Write' && typeof content === 'string') return { sessionId, cwd, call: { tool, path, content } };
  if (tool === 'Edit' && typeof oldString === 'string' && typeof newString === 'string') {
    const replaceAll = raw.tool_input.replace_all === true;
    return { sessionId, cwd, call: { tool, path, oldString, newString, replaceAll } };
  }
  return null;
}

const toLf = (s: string) => s.replaceAll('\r\n', '\n');

function splitLines(s: string): string[] {
  const lines = s.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/**
 * Null means the edit does not match the file exactly once, so it cannot be shown.
 * `mark` sees the whole file, before lines far from the change are dropped.
 */
export function buildLines(
  call: ToolCall,
  before: string | null,
  mark: (lines: DiffLine[]) => DiffLine[] = (lines) => lines,
): { lines: DiffLine[]; occurrences: number } | null {
  const old = toLf(before ?? '');
  let after: string;
  let occurrences = 1;
  if (call.tool === 'Write') {
    after = toLf(call.content);
  } else if (call.oldString === '') {
    if (old.trim() !== '') return null;
    after = toLf(call.newString);
  } else {
    const find = toLf(call.oldString);
    const at = old.indexOf(find);
    occurrences = old.split(find).length - 1;
    if (at < 0 || (occurrences > 1 && !call.replaceAll)) return null;
    after = old.slice(0, at) + toLf(call.newString) + old.slice(at + find.length);
  }
  return { lines: trimContext(mark(diffLines(splitLines(old), splitLines(after)))), occurrences };
}

function trimContext(lines: DiffLine[]): DiffLine[] {
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (l.kind === 'context') return;
    for (let j = i - CONTEXT_LINES; j <= i + CONTEXT_LINES; j++) keep.add(j);
  });
  return lines.filter((_, i) => keep.has(i));
}

export function diffLines(a: string[], b: string[]): DiffLine[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const out: DiffLine[] = [];
  const context = (i: number, j: number) => out.push({ kind: 'context', text: a[i]!, oldNo: i + 1, newNo: j + 1 });
  for (let i = 0; i < head; i++) context(i, i);

  const n = a.length - head - tail;
  const m = b.length - head - tail;
  const width = m + 1;
  // lcs[i * width + j] = longest common run of a[head+i..] and b[head+j..]
  const lcs = n * m <= MAX_CELLS ? new Uint16Array((n + 1) * width) : null;
  if (lcs) {
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * width + j] =
          a[head + i] === b[head + j]
            ? lcs[(i + 1) * width + j + 1]! + 1
            : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
      }
    }
  }
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (lcs && i < n && j < m && a[head + i] === b[head + j]) {
      context(head + i++, head + j++);
    } else if (i < n && (!lcs || j >= m || lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) {
      out.push({ kind: 'removed', text: a[head + i]!, oldNo: head + ++i });
    } else {
      out.push({ kind: 'added', text: b[head + j]!, newNo: head + ++j });
    }
  }
  for (let k = tail; k > 0; k--) context(a.length - k, b.length - k);
  return out;
}
