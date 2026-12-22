import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contrast } from '../src/core/color.ts';
import { shadeLines, syntaxLanguage } from '../src/core/highlight.ts';
import { KINDS } from '../src/core/kinds.ts';
import { OWN_SYNTAX } from '../src/core/syntaxThemes.ts';
import { THEMES } from '../src/core/themes.ts';
import type { DiffLine } from '../src/core/types.ts';

const BACKS = { bg: '#000000', added: '#000000', removed: '#000000' };

test('every kind of file in the checklist has a grammar, except plain text', () => {
  for (const { label, patterns } of KINDS) {
    for (const p of patterns) assert.equal(syntaxLanguage(p.replace('*', 'a')) === null, label === 'Plain text', p);
  }
  assert.equal(syntaxLanguage('src/A.TSX'), 'tsx');
  assert.equal(syntaxLanguage('LICENSE'), null);
});

test('removed lines take their colours from the old file and the rest from the new one', () => {
  const lines: DiffLine[] = [
    { kind: 'removed', text: 'old', oldNo: 1 }, { kind: 'added', text: 'new1', newNo: 1 }, { kind: 'context', text: 'same', oldNo: 2, newNo: 2 },
  ];
  const shaded = shadeLines(lines, { before: [[[3, '#ff0000']], [[4, '#00ff00']]], after: [[[4, '#ffff00']], [[4, '#00ffff']]] }, BACKS);
  assert.deepEqual(shaded.map((l) => l.map(([length, typed]) => [length, typed])), [[[3, '#ff0000']], [[4, '#ffff00']], [[4, '#00ffff']]]);
  assert.notEqual(shaded[0]![0]![1], shaded[0]![0]![2]);
});

test('a line whose colours do not add up to its text stays plain', () => {
  const lines: DiffLine[] = [{ kind: 'added', text: 'abc', newNo: 1 }, { kind: 'added', text: 'abc', newNo: 7 }];
  assert.deepEqual(shadeLines(lines, { before: [], after: [[[2, '#ff0000']]] }, BACKS), [[], []]);
});

test('themes without a published palette bring their own syntax colours', () => {
  const own = THEMES.filter((t) => ['terminal', 'blueprint', 'focus-dark', 'focus-light'].includes(t.id));
  for (const { syntax } of own) assert.ok(OWN_SYNTAX[syntax]!.settings.length > 3, syntax);
});

test('code is readable on the band behind its line, not only on the page', () => {
  // Visual Studio Dark with the default green and red bands.
  const backs = { bg: '#1e1e1e', added: '#373d29', removed: '#4b1818' };
  const colored = ['#569cd6', '#ce9178', '#6a9955', '#d4d4d4'].map((c) => [[1, c]] as [number, string][]);
  for (const kind of ['added', 'removed', 'context'] as const) {
    const lines: DiffLine[] = colored.map((_, i) => ({ kind, text: 'x', oldNo: i + 1, newNo: i + 1 }));
    const back = { added: backs.added, removed: backs.removed, context: backs.bg }[kind];
    for (const [[, typed, ghost]] of shadeLines(lines, { before: colored, after: colored }, backs) as [[number, string, string]][]) {
      assert.ok(contrast(typed, back) >= 4.5 && contrast(ghost, back) >= 2.99, `${kind} ${typed} ${ghost}`);
      assert.ok(contrast(typed, back) / contrast(ghost, back) >= 1.4, `${kind} ${typed} ${ghost}`);
    }
  }
});
