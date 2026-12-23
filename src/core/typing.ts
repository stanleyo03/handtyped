import type { DiffLine, Stats, Target, TypingState } from './types.ts';

/** Gaps between keys longer than this are reading time, not typing time. */
const IDLE_MS = 5000;

export function start(): TypingState {
  return { typed: [], activeMs: 0, lastKeyAt: null, mistakes: 0 };
}

/** Everything the user has to type. Characters in `filled` are skipped, along with spaces they leave stranded. */
export function targets(lines: DiffLine[], filled = ''): Target[] {
  const out: Target[] = [];
  lines.forEach((l, line) => {
    if (l.kind !== 'added' || l.auto) return;
    const end = l.text.slice(0, l.commentAt).trimEnd().length;
    const before = out.length;
    for (let col = l.text.length - l.text.trimStart().length; col < end; col++) {
      const char = l.text[col]!;
      if (char < ' ' || char > '~' || filled.includes(char)) continue;
      const previous = out.length > before ? out.at(-1)!.char : ' ';
      if (filled && char === ' ' && previous === ' ') continue;
      out.push({ line, col, char });
    }
    if (filled && out.length > before && out.at(-1)!.char === ' ') out.pop();
    if (out.length > before) out.push({ line, col: end, char: '\n' });
  });
  return out;
}

/** Indexes of the lines with something to type. */
export function typableLines(lines: DiffLine[], filled = ''): number[] {
  return [...new Set(targets(lines, filled).map((t) => t.line))];
}

/** Fills in everything after the first `max` lines that would be typed. 0 means no limit. */
export function limitLines(lines: DiffLine[], filled: string, max: number): DiffLine[] {
  if (max === 0) return lines;
  const over = new Set(typableLines(lines, filled).slice(max));
  return lines.map((l, i) => (over.has(i) ? { ...l, auto: true } : l));
}

/** Adds the time since the last key, unless it was a pause. */
function clock(s: TypingState, now: number): Pick<TypingState, 'activeMs' | 'lastKeyAt'> {
  const gap = s.lastKeyAt === null ? 0 : now - s.lastKeyAt;
  return { activeMs: s.activeMs + (gap > 0 && gap <= IDLE_MS ? gap : 0), lastKeyAt: now };
}

/** With `wait`, a wrong key is counted but the cursor stays until the right one. */
export function press(t: Target[], s: TypingState, key: string, now: number, wait = false): TypingState {
  const target = t[s.typed.length];
  if (key.length !== 1 || !target) return s;
  if (target.char === '\n' && key !== '\n') return s;
  const held = wait && key !== target.char;
  return {
    ...s,
    ...clock(s, now),
    typed: held ? s.typed : [...s.typed, key],
    mistakes: s.mistakes + (held ? 1 : 0),
  };
}

/**
 * Fills in the rest of the word being typed, or the next word or symbols if none is started, or the rest of the line.
 * It stops at the end of a line, and does not finish a word that has a mistake in it.
 */
export function tabFill(t: Target[], s: TypingState, now: number, unit: 'word' | 'line'): TypingState {
  const from = s.typed.length;
  let end = from;
  if (unit === 'line') while (t[end] && t[end]!.char !== '\n') end++;
  else {
    const kind = (char: string) => (/\w/.test(char) ? 'word' : /\s/.test(char) ? 'space' : 'symbol');
    const joined = (i: number) => {
      const [a, b] = [t[i - 1], t[i]];
      return !!a && !!b && a.line === b.line && a.col + 1 === b.col && kind(a.char) === kind(b.char);
    };
    if (t[from] && kind(t[from].char) === 'word') {
      for (let i = from; joined(i); i--) if (s.typed[i - 1] !== t[i - 1]!.char) return s;
    }
    while (t[end]?.char === ' ') end++;
    if (t[end] && t[end]!.char !== '\n') do end++; while (joined(end));
  }
  if (end === from) return s;
  const added = t.slice(from, end);
  return {
    ...s,
    ...clock(s, now),
    typed: [...s.typed, ...added.map((x) => x.char)],
    completed: [...(s.completed ?? []), ...added.map((_, i) => from + i)],
  };
}

export function backspace(s: TypingState): TypingState {
  if (s.typed.length === 0) return s;
  const typed = s.typed.slice(0, -1);
  return s.completed ? { ...s, typed, completed: s.completed.filter((i) => i < typed.length) } : { ...s, typed };
}

/** How many characters the user typed correctly, without those Tab filled in. */
export function correctKeys(t: Target[], s: TypingState): number {
  return s.typed.filter((key, i) => key === t[i]?.char).length - (s.completed?.length ?? 0);
}

export function stats(t: Target[], s: TypingState): Stats {
  const count = s.typed.length;
  const completed = s.completed?.length ?? 0;
  const correct = correctKeys(t, s);
  const pressed = count - completed + s.mistakes;
  return {
    progress: t.length === 0 ? 1 : count / t.length,
    accuracy: pressed === 0 ? 1 : correct / pressed,
    textAccuracy: count === 0 ? 1 : (correct + completed) / count,
    wpm: s.activeMs === 0 ? 0 : correct / 5 / (s.activeMs / 60_000),
    finished: count >= t.length,
  };
}
