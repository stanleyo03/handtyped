import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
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
  await assert.rejects(run('no-such-claude', [], '', opts), /Could not start "no-such-claude".*handtyped\.claudePath/);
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

const windows = { skip: process.platform === 'win32' ? false : 'only Windows has .cmd files' };

/** A stand-in for the `claude.cmd` that npm creates, which hands its arguments to a Node script. */
function npmProgram(t: TestContext, script: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'type code-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  fs.writeFileSync(path.join(dir, 'cli.js'), script);
  fs.writeFileSync(path.join(dir, 'fake-claude'), '#!/bin/sh\n');
  fs.writeFileSync(path.join(dir, 'fake-claude.cmd'), `@"${process.execPath}" "%~dp0cli.js" %*\r\n`);
  return dir;
}
const opts = (signal = new AbortController().signal, timeoutMs = 10_000) => ({ signal, timeoutMs });
const ECHO = 'process.stdin.on("data", (d) => console.log(JSON.stringify([process.argv.slice(2), String(d)])))';

test('starts a program that npm installed on Windows, by name or by path', windows, async (t) => {
  const dir = npmProgram(t, ECHO);
  const before = process.env.PATH;
  t.after(() => (process.env.PATH = before));
  process.env.PATH = `${dir};${before}`;
  const args = ['-p', 'a b', 'x&y|z>w^', ''];
  for (const command of ['fake-claude', path.join(dir, 'fake-claude'), path.join(dir, 'fake-claude.cmd')]) {
    assert.deepEqual(JSON.parse(await run(command, args, 'why?', opts())), [args, 'why?'], command);
  }
});

test('text that Windows would expand or run is refused', windows, async (t) => {
  const command = path.join(npmProgram(t, ECHO), 'fake-claude.cmd');
  for (const arg of ['%PATH%', 'a" & calc "']) await assert.rejects(run(command, [arg], '', opts()), /cannot contain/);
});

test('timing out or cancelling also stops the program behind a .cmd file', windows, async (t) => {
  const dir = npmProgram(t, 'require("fs").writeFileSync(__dirname + "/pid", String(process.pid)); setTimeout(() => {}, 60000)');
  const command = path.join(dir, 'fake-claude.cmd');
  const pidFile = path.join(dir, 'pid');
  const pid = async () => {
    while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, 'utf8')) await sleep(20);
    const id = Number(fs.readFileSync(pidFile, 'utf8'));
    fs.rmSync(pidFile);
    return id;
  };
  const stopped = async (id: number) => {
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(id, 0);
      } catch {
        return true;
      }
      await sleep(50);
    }
    return false;
  };

  const slow = assert.rejects(run(command, [], '', opts(undefined, 1500)), /took too long/);
  const slowPid = await pid();
  await slow;
  assert.ok(await stopped(slowPid));

  const c = new AbortController();
  const cancelled = assert.rejects(run(command, [], '', opts(c.signal)), { name: 'AbortError' });
  const cancelledPid = await pid();
  c.abort();
  await cancelled;
  assert.ok(await stopped(cancelledPid));
});

test('an explanation is asked for with what is known about the file', () => {
  const change = { id: '1', path: 'a.ts', languageId: 'typescript', occurrences: 1, lines: [{ kind: 'added' as const, text: 'go();' }] };
  assert.match(buildPrompt(change, 0, 'go', 'What the file is for: totals.'), /<about-the-file>\nWhat the file is for: totals\./);
  assert.doesNotMatch(buildPrompt(change, 0, 'go'), /about-the-file/);
});
