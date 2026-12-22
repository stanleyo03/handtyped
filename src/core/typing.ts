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

/** With `wait`, a wrong key is counted but the cursor stays until the right one. */
export function press(t: Target[], s: TypingState, key: string, now: number, wait = false): TypingState {
  const target = t[s.typed.length];
  if (key.length !== 1 || !target) return s;
  if (target.char === '\n' && key !== '\n') return s;
  const gap = s.lastKeyAt === null ? 0 : now - s.lastKeyAt;
  const held = wait && key !== target.char;
  return {
    typed: held ? s.typed : [...s.typed, key],
    mistakes: s.mistakes + (held ? 1 : 0),
    activeMs: s.activeMs + (gap > 0 && gap <= IDLE_MS ? gap : 0),
    lastKeyAt: now,
  };
}

export function backspace(s: TypingState): TypingState {
  return s.typed.length === 0 ? s : { ...s, typed: s.typed.slice(0, -1) };
}

export function stats(t: Target[], s: TypingState): Stats {
  const count = s.typed.length;
  const correct = s.typed.filter((key, i) => key === t[i]?.char).length;
  return {
    progress: t.length === 0 ? 1 : count / t.length,
    accuracy: count + s.mistakes === 0 ? 1 : correct / (count + s.mistakes),
    textAccuracy: count === 0 ? 1 : correct / count,
    wpm: s.activeMs === 0 ? 0 : correct / 5 / (s.activeMs / 60_000),
    finished: count >= t.length,
  };
}
