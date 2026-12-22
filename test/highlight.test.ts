import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shadeLines, syntaxLanguage } from '../src/core/highlight.ts';
import { KINDS } from '../src/core/kinds.ts';
import { OWN_SYNTAX } from '../src/core/syntaxThemes.ts';
import { THEMES } from '../src/core/themes.ts';
import type { DiffLine } from '../src/core/types.ts';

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
  const shaded = shadeLines(lines, { before: [[[3, '#ff0000']], [[4, '#00ff00']]], after: [[[4, '#ffff00']], [[4, '#00ffff']]] }, '#000000', '#ffffff');
  assert.deepEqual(shaded.map((l) => l.map(([length, typed]) => [length, typed])), [[[3, '#ff0000']], [[4, '#ffff00']], [[4, '#00ffff']]]);
  assert.notEqual(shaded[0]![0]![1], shaded[0]![0]![2]);
});

test('a line whose colours do not add up to its text stays plain', () => {
  const lines: DiffLine[] = [{ kind: 'added', text: 'abc', newNo: 1 }, { kind: 'added', text: 'abc', newNo: 7 }];
  assert.deepEqual(shadeLines(lines, { before: [], after: [[[2, '#ff0000']]] }, '#000000', '#ffffff'), [[], []]);
});

test('themes without a published palette bring their own syntax colours', () => {
  const own = THEMES.filter((t) => ['terminal', 'blueprint', 'focus-dark', 'focus-light'].includes(t.id));
  for (const { syntax } of own) assert.ok(OWN_SYNTAX[syntax]!.settings.length > 3, syntax);
});
