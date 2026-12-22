import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrompt, claudeArgs, run } from '../src/core/explain.ts';
import type { Change } from '../src/core/types.ts';

const node = (script: string, stdin = '', signal = new AbortController().signal, timeoutMs = 10_000) =>
  run(process.execPath, ['-e', script], stdin, { signal, timeoutMs });

test('returns what the program prints, given the prompt on stdin', async () => {
  assert.equal(await node('process.stdin.pipe(process.stdout)', ' why ünïcode? \n'), 'why ünïcode?');
});

test('a failing program gives a readable error with its message', async () => {
  await assert.rejects(node('console.error("Please log in"); process.exit(1)'), /Claude could not answer: Please log in/);
});

test('a program that prints its error to stdout is still reported', async () => {
  await assert.rejects(node('console.log("Credit too low"); process.exit(1)'), /Claude could not answer: Credit too low/);
});

test('a missing program says which setting to change', async () => {
  const opts = { signal: new AbortController().signal, timeoutMs: 1000 };
  await assert.rejects(run('no-such-claude', [], '', opts), /Could not start "no-such-claude".*typecode\.claudePath/);
});

test('slow answers time out', async () => {
  await assert.rejects(node('setTimeout(()=>{}, 60000)', '', undefined, 300), /took too long/);
});

test('cancelling stops the program', async () => {
  const c = new AbortController();
  const p = node('setTimeout(()=>{}, 60000)', '', c.signal);
  c.abort();
  await assert.rejects(p, { name: 'AbortError' });
  await assert.rejects(node('', '', AbortSignal.abort()), { name: 'AbortError' });
});

test('Claude runs without tools, hooks or saved sessions', () => {
  assert.deepEqual(claudeArgs('haiku'), [
    '-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--model', 'haiku', '--tools', '',
  ]);
});

test('the prompt holds the selection, the file and nearby code', () => {
  const change: Change = {
    id: '1', path: '/p/cart.ts', languageId: 'typescript', occurrences: 1,
    lines: [
      { kind: 'context', text: 'const near = 1;' },
      { kind: 'removed', text: 'gone' },
      { kind: 'added', text: 'near?.toFixed()' },
      ...Array.from({ length: 60 }, (_, i) => ({ kind: 'added' as const, text: `far${i}` })),
    ],
  };
  const p = buildPrompt(change, 2, '?.');
  for (const part of ['cart.ts', 'const near = 1;', 'near?.toFixed()', '<selection>\n?.\n</selection>', '150 words']) {
    assert.ok(p.includes(part), part);
  }
  assert.ok(!p.includes('gone'));
  assert.ok(!p.includes('far59'));
});
