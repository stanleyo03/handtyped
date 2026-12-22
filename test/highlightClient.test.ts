import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { syntaxLanguage } from '../src/core/highlight.ts';
import { KINDS } from '../src/core/kinds.ts';
import { HighlightClient } from '../src/highlightClient.ts';

// `npm test` builds this first.
const WORKER = path.resolve('dist/highlighter.cjs');
const source = (after: string) => ({ before: '', after });

test('a large file is coloured without holding up anything else', async (t) => {
  const client = new HighlightClient(WORKER);
  t.after(() => client.dispose());
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 5);
  const colored = await client.highlight(source('const a = `b ${c}`;\n'.repeat(4000)), 'a.ts', 'dark-plus');
  clearInterval(timer);
  assert.equal(colored!.after.length, 4001);
  assert.ok(longest < 250, `blocked for ${longest} ms`);
});

test('only the newest waiting request is kept, and answers go to the right one', async (t) => {
  const client = new HighlightClient(WORKER);
  t.after(() => client.dispose());
  const [first, second, third] = await Promise.allSettled([
    client.highlight(source('1'), 'a.ts', 'dark-plus'), client.highlight(source('1\n2'), 'a.ts', 'dark-plus'), client.highlight(source('1\n2\n3'), 'a.ts', 'dark-plus'),
  ]);
  assert.equal(first.status === 'fulfilled' && first.value!.after.length, 1);
  assert.equal(second.status, 'rejected');
  assert.equal(third.status === 'fulfilled' && third.value!.after.length, 3);
});

test('a failure is reported and does not stop later requests', async (t) => {
  const client = new HighlightClient(WORKER);
  t.after(() => client.dispose());
  await assert.rejects(client.highlight(source('1'), 'a.ts', 'no-such-theme'));
  assert.ok(await client.highlight(source('1'), 'a.ts', 'dark-plus'));
  // The first is missing. The second is refused before a worker starts, because the path is not absolute.
  for (const file of [path.resolve('dist/missing.cjs'), 'dist/highlighter.cjs']) {
    const broken = new HighlightClient(file);
    t.after(() => broken.dispose());
    await assert.rejects(broken.highlight(source('1'), 'a.ts', 'dark-plus'));
    await assert.rejects(broken.highlight(source('1'), 'a.ts', 'dark-plus'));
  }
});

test('work that takes too long is given up', async (t) => {
  const client = new HighlightClient(WORKER, 1);
  t.after(() => client.dispose());
  await assert.rejects(client.highlight(source('const a = 1;\n'.repeat(4000)), 'a.ts', 'dark-plus'), /too long/);
});

test('the built highlighter colours every kind of code', async (t) => {
  const client = new HighlightClient(WORKER);
  t.after(() => client.dispose());
  const files = KINDS.flatMap(({ patterns }) => patterns.map((p) => p.replace('*', 'a'))).filter((file) => syntaxLanguage(file));
  assert.ok(files.includes('a.cpp'));
  for (const file of files) assert.ok(await client.highlight(source('"a" 1\n'), file, 'dark-plus'), file);
});
