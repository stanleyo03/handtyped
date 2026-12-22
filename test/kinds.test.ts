import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChoice, isTyped, kindOf, KINDS, skippedPart, skipPattern } from '../src/core/kinds.ts';
import { DEFAULTS } from '../src/core/preferences.ts';

const checked = (exclude: string[]) => KINDS.filter((k) => isTyped(k, exclude)).map((k) => k.label);

test('code is typed by default, and documents and data are not', () => {
  const labels = checked(DEFAULTS.exclude);
  for (const l of ['JavaScript and TypeScript', 'Python', 'CSS', 'HTML']) assert.ok(labels.includes(l), l);
  for (const l of ['Markdown', 'JSON', 'YAML']) assert.ok(!labels.includes(l), l);
});

test('saving the list unchanged changes nothing', () => {
  for (const exclude of [DEFAULTS.exclude, ['*.css'], ['gen/**', '*.scss'], []]) {
    assert.deepEqual(applyChoice(exclude, checked(exclude)), exclude);
  }
});

test('unticking a kind excludes all its patterns and keeps custom ones', () => {
  const before = ['gen/**', '*.css'];
  const out = applyChoice(['gen/**'], checked(['gen/**']).filter((l) => l !== 'CSS'));
  assert.equal(out[0], 'gen/**');
  assert.ok(out.includes('*.css') && out.includes('*.scss'));
  assert.deepEqual(applyChoice(before, [...checked(before), 'CSS']), ['gen/**']);
});

test('no pattern belongs to two kinds', () => {
  const all = KINDS.flatMap((k) => k.patterns);
  assert.equal(new Set(all).size, all.length);
});

test('skipPattern covers extensions, dotfiles and plain names', () => {
  assert.deepEqual(skipPattern('src/a.module.css'), { pattern: '*.css', label: '.css files' });
  assert.deepEqual(skipPattern('A.CSS'), { pattern: '*.css', label: '.css files' });
  assert.deepEqual(skipPattern('build/Makefile'), { pattern: 'Makefile', label: 'files named Makefile' });
  assert.deepEqual(skipPattern('.gitignore'), { pattern: '.gitignore', label: 'files named .gitignore' });
});

test('a partly skipped kind says which part', () => {
  const css = KINDS.find((k) => k.label === 'CSS')!;
  assert.equal(skippedPart(css, ['*.scss', '*.md']), '*.scss');
  assert.equal(skippedPart(css, []), '');
  assert.equal(skippedPart(css, css.patterns), '');
});

test('kindOf names the language of a file without naming the file', () => {
  assert.equal(kindOf('src/secret.TSX'), 'JavaScript and TypeScript');
  assert.equal(kindOf('Makefile'), 'Other');
});
