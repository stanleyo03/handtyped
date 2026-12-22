import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DiffLine, TypingState } from '../src/core/types.ts';
import { backspace, limitLines, press, start, stats, targets } from '../src/core/typing.ts';

const added = (text: string, auto = false): DiffLine => ({ kind: 'added', text, auto });
const chars = (lines: DiffLine[]) => targets(lines).map((t) => t.char).join('');

function type(lines: DiffLine[], keys: string, stepMs = 100): TypingState {
  const t = targets(lines);
  let s = start();
  [...keys].forEach((key, i) => (s = press(t, s, key, 1000 + i * stepMs)));
  return s;
}

test('targets cover only added, non-boilerplate lines', () => {
  const lines: DiffLine[] = [
    { kind: 'context', text: 'ctx' },
    { kind: 'removed', text: 'old' },
    added('// note', true),
    added('ab'),
    added(''),
    added('c'),
  ];
  assert.equal(chars(lines), 'ab\nc\n');
  assert.deepEqual(targets(lines)[3], { line: 5, col: 0, char: 'c' });
});

test('targets skip indentation and trailing whitespace but keep inner spaces', () => {
  assert.equal(chars([added('\t  a b  ')]), 'a b\n');
  assert.equal(targets([added('  a')])[0]?.col, 2);
});

test('targets skip characters outside printable ASCII', () => {
  assert.equal(chars([added('a“é”b')]), 'ab\n');
  assert.equal(chars([added('a\tb')]), 'ab\n');
  assert.equal(chars([added('你好')]), '');
});

test('right and wrong keys both advance, but only right ones count', () => {
  const lines = [added('abc')];
  const s = type(lines, 'axc');
  assert.deepEqual(s.typed, ['a', 'x', 'c']);
  assert.equal(stats(targets(lines), s).accuracy, 2 / 3);
});

test('backspace removes the last entry, across line ends, and is harmless at the start', () => {
  const s = type([added('a'), added('b')], 'a\n');
  assert.deepEqual(backspace(s).typed, ['a']);
  assert.deepEqual(backspace(start()), start());
});

test('only Enter advances at a line end', () => {
  const lines = [added('a'), added('b')];
  assert.deepEqual(type(lines, 'ab').typed, ['a']);
  assert.deepEqual(type(lines, 'a\nb').typed, ['a', '\n', 'b']);
});

test('Enter in the middle of a line counts as a wrong character', () => {
  const lines = [added('ab')];
  const s = type(lines, '\nb');
  assert.deepEqual(s.typed, ['\n', 'b']);
  assert.equal(stats(targets(lines), s).accuracy, 0.5);
});

test('multi-character and empty input leaves the state unchanged', () => {
  const t = targets([added('abc')]);
  assert.deepEqual(press(t, start(), 'abc', 1), start());
  assert.deepEqual(press(t, start(), '', 1), start());
});

test('keys after the end are ignored', () => {
  assert.equal(type([added('a')], 'a\nzz').typed.length, 2);
});

test('fixing a typo restores accuracy', () => {
  const lines = [added('abcdefghi')];
  const t = targets(lines);
  let s = type(lines, 'abcdefghx\n');
  assert.equal(stats(t, s).accuracy, 0.9);
  s = backspace(backspace(s));
  s = press(t, press(t, s, 'i', 5000), '\n', 5100);
  assert.equal(stats(t, s).accuracy, 1);
  assert.equal(stats(t, s).finished, true);
});

test('WPM is correct characters / 5 per active minute', () => {
  const t = targets([added('a'.repeat(49))]);
  const s: TypingState = { typed: t.map((x) => x.char), activeMs: 60_000, lastKeyAt: 0, mistakes: 0 };
  assert.equal(stats(t, s).wpm, 10);
});

test('long pauses do not count towards active time', () => {
  const t = targets([added('abc')]);
  let s = press(t, start(), 'a', 1000);
  s = press(t, s, 'b', 2000);
  s = press(t, s, 'c', 32_000);
  assert.equal(s.activeMs, 1000);
});

test('WPM is 0 before any time has passed', () => {
  const lines = [added('abc')];
  assert.equal(stats(targets(lines), type(lines, 'a')).wpm, 0);
});

test('a change with nothing to type is already finished', () => {
  assert.deepEqual(stats([], start()), { progress: 1, accuracy: 1, textAccuracy: 1, wpm: 0, finished: true });
});

test('progress is the share of positions typed', () => {
  const lines = [added('abc')];
  assert.equal(stats(targets(lines), type(lines, 'ax')).progress, 0.5);
  assert.equal(stats(targets(lines), type(lines, 'ax')).finished, false);
});

const without = (text: string, filled: string) => targets([added(text)], filled).map((t) => t.char).join('');

test('punctuation that is filled in is not typed, and leaves no stray spaces', () => {
  assert.equal(without('foo(a, b);', ';,()'), 'fooa b\n');
  assert.equal(without('if (x) {', '(){}'), 'if x\n');
  assert.equal(without('f( a ) + { b }', '(){}'), 'f a + b\n');
  assert.equal(without('  });', '(){};'), '');
  assert.equal(without("s = 'hi'", '\'"`'), 's = hi\n');
  assert.equal(without('a  =  b;', ''), 'a  =  b;\n');
});

test('limitLines keeps the first lines that would be typed', () => {
  const lines = [added('// c', true), added('a'), added(''), added('});'), added('b'), added('c')];
  const auto = (max: number, filled = '') => limitLines(lines, filled, max).map((l) => !!l.auto);
  assert.deepEqual(auto(2), [true, false, false, false, true, true]);
  assert.deepEqual(auto(2, '(){};'), [true, false, false, false, false, true]);
  assert.deepEqual(limitLines(lines, '', 0), lines);
  assert.deepEqual(limitLines(lines, '', 4), lines);
});

test('when waiting for the right key, a wrong one counts but does not advance', () => {
  const lines = [added('ab')];
  const t = targets(lines);
  let s = press(t, start(), 'x', 1000, true);
  assert.deepEqual([s.typed, s.mistakes], [[], 1]);
  s = press(t, press(t, s, 'a', 1100, true), 'b', 1200, true);
  s = press(t, s, 'z', 1300, true);
  assert.deepEqual([s.typed, s.mistakes], [['a', 'b'], 1]);
  s = press(t, s, '\n', 1400, true);
  const result = stats(t, s);
  assert.equal(result.accuracy, 0.75);
  assert.equal(result.textAccuracy, 1);
  assert.equal(result.finished, true);
});

test('a line ends where its filled-in comment starts', () => {
  const t = targets([{ kind: 'added', text: 'a = {}  # why', commentAt: 8 }]);
  assert.equal(t.map((x) => x.char).join(''), 'a = {}\n');
  assert.deepEqual(t.at(-1), { line: 0, col: 6, char: '\n' });
});
