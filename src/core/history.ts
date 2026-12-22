/** `chars` counts the characters typed correctly. Neither kind says which file or what code it was. */
export type Entry =
  | { type: 'typed'; at: number; language: string; lines: number; chars: number; activeMs: number; accuracy: number }
  | { type: 'check'; at: number; correct: boolean };
type Typed = Extract<Entry, { type: 'typed' }>;

export type Totals = { lines: number; changes: number; wpm: number; accuracy: number };
export type Day = { at: number; lines: number; wpm: number | null; accuracy: number | null };
export type Summary = {
  streak: number;
  total: Totals;
  /** Oldest first, ending today. */
  days: Day[];
  languages: (Totals & { language: string })[];
  checks: { correct: number; total: number };
};

const DAYS = 30;
const LAST_DATE = 8.64e15;

function parseEntry(line: string): Entry[] {
  let raw: Record<string, unknown> | null;
  try {
    raw = JSON.parse(line) as Record<string, unknown> | null;
  } catch {
    return []; // Cut short by a crash, for example.
  }
  const { type, at, language, lines, chars, activeMs, accuracy, correct } = raw ?? {};
  const amount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!amount(at) || at > LAST_DATE) return [];
  if (type === 'check') return typeof correct === 'boolean' ? [{ type, at, correct }] : [];
  if (type !== 'typed' || typeof language !== 'string') return [];
  if (!amount(lines) || !amount(chars) || !amount(activeMs) || !amount(accuracy) || accuracy > 1) return [];
  return [{ type, at, language, lines, chars, activeMs, accuracy }];
}

/** Reads one JSON object per line and skips lines it cannot use. */
export const parseHistory = (text: string): Entry[] => text.split(/\r?\n/).flatMap(parseEntry);

function add(entries: Typed[]): Totals {
  const sum = (value: (e: Typed) => number) => entries.reduce((n, e) => n + value(e), 0);
  const chars = sum((e) => e.chars);
  const minutes = sum((e) => e.activeMs) / 60_000;
  return {
    lines: sum((e) => e.lines),
    changes: entries.length,
    wpm: minutes === 0 ? 0 : chars / 5 / minutes,
    accuracy: chars === 0 ? 0 : sum((e) => e.accuracy * e.chars) / chars,
  };
}

/** Midnight `ago` days before `at`. Goes through the calendar because some days have 23 or 25 hours. */
function dayStart(at: number, ago = 0): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - ago).getTime();
}

export function summarize(entries: Entry[], now: number): Summary {
  const typed = entries.filter((e) => e.type === 'typed');
  const checks = entries.filter((e) => e.type === 'check');
  const byDay = Map.groupBy(typed, (e) => dayStart(e.at));
  let ago = byDay.has(dayStart(now)) ? 0 : 1; // Today still counts as possible.
  let streak = 0;
  while (byDay.has(dayStart(now, ago++))) streak++;
  return {
    streak,
    total: add(typed),
    days: Array.from({ length: DAYS }, (_, i) => {
      const at = dayStart(now, DAYS - 1 - i);
      const { lines, wpm, accuracy } = add(byDay.get(at) ?? []);
      return { at, lines, wpm: wpm || null, accuracy: accuracy || null };
    }),
    languages: [...Map.groupBy(typed, (e) => e.language)]
      .map(([language, list]) => ({ language, ...add(list) }))
      .sort((a, b) => b.lines - a.lines),
    checks: { correct: checks.filter((e) => e.correct).length, total: checks.length },
  };
}
