import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Entry, parseHistory, summarize } from '../src/core/history.ts';

const at = (day: number, hour = 12, month = 11) => new Date(2026, month, day, hour).getTime();
const typed = (when: number, extra: Partial<Extract<Entry, { type: 'typed' }>> = {}): Entry => ({
  type: 'typed', at: when, language: 'Python', lines: 10, chars: 300, activeMs: 60_000, accuracy: 0.9, ...extra,
});

test('damaged lines are skipped and good ones kept', () => {
  const good = [typed(at(1)), { type: 'check', at: at(1), correct: true } as Entry];
  const lines = [
    JSON.stringify(good[0]), '{"type":"typed","at":', '', 'null', '[]', JSON.stringify({ ...good[0], accuracy: 7 }),
    JSON.stringify({ ...good[0], lines: '9' }), JSON.stringify({ ...good[0], chars: -1 }), JSON.stringify({ ...good[0], at: 1e300 }),
    JSON.stringify({ ...good[0], language: 5 }), '{"type":"check","at":1}', '{"type":"other","at":1}', JSON.stringify(good[1]),
  ];
  assert.deepEqual(parseHistory(lines.join('\r\n')), good);
  assert.deepEqual(parseHistory(''), []);
});

test('the streak counts days in a row, and today may still be to come', () => {
  const streak = (days: number[], now: number) => summarize(days.map((d) => typed(at(d))), now).streak;
  assert.equal(streak([], at(10)), 0);
  assert.equal(streak([10], at(10)), 1);
  assert.equal(streak([8, 9], at(10)), 2);
  assert.equal(streak([7, 8], at(10)), 0);
  assert.equal(streak([5, 7, 8, 8, 9, 10], at(10)), 4);
  assert.equal(summarize([typed(at(9, 23)), typed(at(10, 0))], at(10, 1)).streak, 2);
});

test('the streak survives clock changes', () => {
  for (const [month, day] of [[2, 8], [2, 29], [9, 25], [10, 1]] as const) {
    const entries = [-1, 0, 1].map((d) => typed(at(day + d, 0, month)));
    assert.equal(summarize(entries, at(day + 1, 23, month)).streak, 3);
  }
});

test('speed is weighted by time and accuracy by characters', () => {
  const s = summarize([typed(at(10), { chars: 100, activeMs: 60_000, accuracy: 1 }), typed(at(10), { chars: 900, activeMs: 180_000, accuracy: 0.9 })], at(10));
  assert.equal(s.total.wpm, 50);
  assert.equal(s.total.accuracy.toFixed(3), '0.910');
  assert.deepEqual([s.total.lines, s.total.changes], [20, 2]);
});

test('the summary covers 30 days, languages and quick checks', () => {
  const s = summarize([
    typed(at(1, 12, 9)), typed(at(10), { language: 'Rust', lines: 50 }), typed(at(9)),
    { type: 'check', at: at(9), correct: true }, { type: 'check', at: at(9), correct: false },
  ], at(10));
  assert.equal(s.days.length, 30);
  assert.deepEqual(s.days.slice(-3).map((d) => d.lines), [0, 10, 50]);
  assert.equal(s.days.at(-3)!.wpm, null);
  assert.deepEqual(s.languages.map((l) => [l.language, l.lines]), [['Rust', 50], ['Python', 20]]);
  assert.deepEqual(s.checks, { correct: 1, total: 2 });
});

test('no history and no time spent do not divide by zero', () => {
  assert.deepEqual(summarize([], at(10)).total, { lines: 0, changes: 0, wpm: 0, accuracy: 0 });
  assert.equal(summarize([typed(at(10), { activeMs: 0, chars: 0 })], at(10)).total.wpm, 0);
});
