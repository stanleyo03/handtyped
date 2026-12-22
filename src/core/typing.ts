import type { DiffLine, Stats, Target, TypingState } from './types.ts';

/** Gaps between keys longer than this are reading time, not typing time. */
const IDLE_MS = 5000;

export function start(): TypingState {
  return { typed: [], activeMs: 0, lastKeyAt: null };
}

export function targets(lines: DiffLine[]): Target[] {
  const out: Target[] = [];
  lines.forEach((l, line) => {
    if (l.kind !== 'added' || l.auto) return;
    const end = l.text.trimEnd().length;
    const before = out.length;
    for (let col = l.text.length - l.text.trimStart().length; col < end; col++) {
      const char = l.text[col]!;
      if (char >= ' ' && char <= '~') out.push({ line, col, char });
    }
    if (out.length > before) out.push({ line, col: end, char: '\n' });
  });
  return out;
}

export function press(t: Target[], s: TypingState, key: string, now: number): TypingState {
  const target = t[s.typed.length];
  if (key.length !== 1 || !target) return s;
  if (target.char === '\n' && key !== '\n') return s;
  const gap = s.lastKeyAt === null ? 0 : now - s.lastKeyAt;
  return {
    typed: [...s.typed, key],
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
    accuracy: count === 0 ? 1 : correct / count,
    wpm: s.activeMs === 0 ? 0 : correct / 5 / (s.activeMs / 60_000),
    finished: count >= t.length,
  };
}
