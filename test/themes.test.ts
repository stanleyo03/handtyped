import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { contrast, shades } from '../src/core/color.ts';
import { THEMES, TOKENS } from '../src/core/themes.ts';

test('the theme setting offers VS Code and every theme, in order', () => {
  const setting = JSON.parse(fs.readFileSync('package.json', 'utf8')).contributes.configuration.properties['handtyped.theme'];
  assert.deepEqual(setting.enum, ['vscode', ...THEMES.map((t) => t.id)]);
  assert.deepEqual(setting.enumItemLabels, ['Match VS Code', ...THEMES.map((t) => t.label)]);
});

test('every theme sets every colour, and its text is readable', () => {
  const weak: string[] = [];
  for (const { id, colors: c } of THEMES) {
    for (const token of TOKENS) assert.match(c[token], /^#[0-9a-f]{6}$/, `${id} ${token}`);
    const pairs = [
      ...(['ink', 'ghost', 'muted', 'comment', 'wrong'] as const).flatMap((t) => [[t, 'bg'], [t, 'added']] as const),
      ['muted', 'removed'], ['accent', 'bg'], ['number', 'bg', 3], ['button-ink', 'button'], ['field-ink', 'field'], ['ink', 'warn'], ['bg', 'cursor'],
    ] as const;
    for (const [text, back, least = 4.5] of pairs) {
      const ratio = contrast(c[text], c[back]);
      if (ratio < least) weak.push(`${id}: ${text} on ${back} ${ratio.toFixed(2)}`);
    }
    if (contrast(c.ink, c.ghost) < 1.5) weak.push(`${id}: typed and untyped look alike ${contrast(c.ink, c.ghost).toFixed(2)}`);
  }
  assert.deepEqual(weak, []);
});

test('contrast matches the published formula', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48');
});

test('typed and untyped shades of a colour are readable and differ, even for dim colours', () => {
  for (const [bg, ink] of [['#1e1e1e', '#d4d4d4'], ['#ffffff', '#000000'], ['#282a36', '#f8f8f2'], ['#000000', '#ffffff']] as const) {
    for (const color of ['#569cd6', '#6272a4', '#333333', '#eeeeee', '#ff0000', '#0000ff', bg, ink]) {
      const [typed, ghost] = shades(color, bg);
      const label = `${color} on ${bg}: ${typed} ${ghost}`;
      assert.ok(contrast(typed, bg) >= 4.5, label);
      assert.ok(contrast(ghost, bg) >= 2.9, label);
      assert.ok(contrast(typed, bg) / contrast(ghost, bg) >= 1.4, label);
    }
  }
});

test('a colour made readable keeps its hue', () => {
  const spread = (c: string) => Math.max(...[1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16))) - Math.min(...[1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16)));
  const [typed] = shades('#569cd6', '#373d29');
  assert.ok(spread(typed) > 0.8 * spread('#569cd6'), typed);
});
