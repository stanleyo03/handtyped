import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DEFAULTS, filledCharacters, readPreferences } from '../src/core/preferences.ts';

const read = (values: Record<string, unknown>) => readPreferences((key) => values[key]);

test('missing settings give the defaults, which match package.json', () => {
  assert.deepEqual(read({}), DEFAULTS);
  const { properties } = JSON.parse(fs.readFileSync('package.json', 'utf8')).contributes.configuration;
  for (const [key, value] of Object.entries(DEFAULTS)) assert.deepEqual(properties[`handtyped.${key}`].default, value, key);
});

test('valid settings are used', () => {
  const values = {
    minAccuracy: 75, exclude: ['*.css'], comments: 'verbose', maxLines: 40, onMistake: 'wait',
    theme: 'nord', syntaxHighlighting: false, quickCheck: false, tabCompletion: 'line', briefing: false,
    fillIn: { imports: false, comments: false, boilerplate: false, semicolons: true, commas: true, brackets: true, quotes: true },
  };
  assert.deepEqual(read(values), values);
});

test('the on and off values Tab completion used to have still work', () => {
  assert.equal(read({ tabCompletion: false }).tabCompletion, 'off');
  assert.equal(read({ tabCompletion: true }).tabCompletion, 'word');
});

test('unusable settings fall back one by one', () => {
  for (const bad of [
    { minAccuracy: '90' }, { minAccuracy: 101 }, { minAccuracy: Number.NaN }, { exclude: '*.css' }, { comments: 'loud' },
    { maxLines: 'abc' }, { maxLines: -1 }, { maxLines: 2.5 }, { onMistake: null }, { fillIn: [] }, { fillIn: 'imports' },
    { theme: 'neon' }, { theme: 4 }, { syntaxHighlighting: 'yes' }, { quickCheck: 1 }, { tabCompletion: 'on' }, { tabCompletion: 1 }, { briefing: null },
  ]) assert.deepEqual(read(bad), DEFAULTS, JSON.stringify(bad));
  assert.deepEqual(read({ exclude: ['*.css', 3] }).exclude, ['*.css']);
  assert.deepEqual(read({ fillIn: { quotes: true, imports: 'no' } }).fillIn, { ...DEFAULTS.fillIn, quotes: true });
});

test('filledCharacters lists the punctuation that is not typed', () => {
  assert.equal(filledCharacters(DEFAULTS.fillIn), '');
  const all = filledCharacters({ ...DEFAULTS.fillIn, semicolons: true, commas: true, brackets: true, quotes: true });
  assert.deepEqual([...all].sort(), [...';,()[]{}\'"`'].sort());
});
