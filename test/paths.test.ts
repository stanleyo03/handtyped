import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { contains, isExcluded } from '../src/core/paths.ts';

test('contains matches the folder and what is under it, not siblings', () => {
  const root = path.resolve('/work/app');
  assert.equal(contains(root, path.join(root, 'src', 'a.ts')), true);
  assert.equal(contains(root, path.resolve('/work/app2/a.ts')), false);
  assert.equal(contains(root, path.resolve('/work/a.ts')), false);
  assert.equal(contains(root, path.join(root, '..cache', 'a.ts')), true);
});

test('contains ignores case on Windows', { skip: process.platform !== 'win32' }, () => {
  assert.equal(contains('c:\\Work\\App', 'C:\\work\\app\\a.ts'), true);
});

test('patterns without a slash match the file name anywhere', () => {
  assert.equal(isExcluded('docs/deep/a.md', ['*.md']), true);
  assert.equal(isExcluded('docs\\a.MD', ['*.md']), true);
  assert.equal(isExcluded('a.mdx', ['*.md']), false);
  assert.equal(isExcluded('axmd', ['*.md']), false);
});

test('patterns with a slash match the whole relative path', () => {
  assert.equal(isExcluded('gen/x/a.ts', ['gen/**']), true);
  assert.equal(isExcluded('src/gen/a.ts', ['gen/**']), false);
  assert.equal(isExcluded('src/gen/a.ts', ['**/gen/**']), true);
  assert.equal(isExcluded('gen/a.ts', ['**/gen/**']), true);
  assert.equal(isExcluded('gen/x/a.ts', ['gen/*.ts']), false);
});
