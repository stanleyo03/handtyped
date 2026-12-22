import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { createHandler } from '../src/core/intake.ts';
import { ChangeQueue } from '../src/core/queue.ts';

function setup(t: TestContext, exclude: string[] = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'typecode-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const queue = new ChangeQueue();
  const handle = createHandler({ queue, folders: () => [root], exclude: () => exclude });
  const send = (tool_name: string, tool_input: object) =>
    handle({ session_id: 's', cwd: root, tool_name, tool_input }, new AbortController().signal);
  return { root, queue, send, handle, file: path.join(root, 'src', 'a.ts') };
}
const tick = () => new Promise((r) => setTimeout(r, 30));

test('a code change is queued with a readable path and boilerplate marked', async (t) => {
  const { queue, send, file } = setup(t);
  const decision = send('Write', { file_path: file, content: "import a from 'a';\ngo();\n" });
  await tick();
  const change = queue.current()!;
  assert.equal(change.path, 'src/a.ts');
  assert.equal(change.languageId, 'typescript');
  assert.deepEqual(change.lines.map((l) => l.auto), [true, false]);
  queue.complete(change.id);
  assert.deepEqual(await decision, { type: 'allow' });
});

test('a rejection tells Claude who rejected it and why', async (t) => {
  const { queue, send, file } = setup(t);
  const decision = send('Write', { file_path: file, content: 'x' });
  await tick();
  queue.reject(queue.current()!.id, 'use a map');
  assert.deepEqual(await decision, {
    type: 'deny', reason: 'The user rejected this change in TypeCode. Their reason: use a map',
  });
});

test('excluded files, files elsewhere, and edits that change nothing are left to Claude Code', async (t) => {
  const { root, queue, send } = setup(t, ['*.md']);
  fs.writeFileSync(path.join(root, 'same.ts'), 'x\r\n');
  for (const [file_path, content] of [
    [path.join(root, 'README.md'), 'hi'],
    [path.join(os.tmpdir(), 'other.ts'), 'x'],
    [path.join(root, 'same.ts'), 'x\n'],
  ]) assert.deepEqual(await send('Write', { file_path, content }), { type: 'pass' });
  assert.deepEqual(await send('Edit', { file_path: path.join(root, 'same.ts'), old_string: 'zz', new_string: 'y' }), { type: 'pass' });
  assert.equal(queue.size(), 0);
});

test('input that cannot be read is blocked', async (t) => {
  const { handle } = setup(t);
  assert.equal((await handle({ nope: 1 }, new AbortController().signal)).type, 'deny');
});

test('a retry is allowed only while the file is unchanged', async (t) => {
  const { root, queue, send } = setup(t);
  const file_path = path.join(root, 'b.ts');
  fs.writeFileSync(file_path, 'a\n');
  const edit = { file_path, old_string: 'a', new_string: 'b' };
  const first = send('Edit', edit);
  await tick();
  queue.complete(queue.current()!.id);
  await first;
  assert.deepEqual(await send('Edit', edit), { type: 'allow' });
  fs.writeFileSync(file_path, 'a\nmore\n');
  void send('Edit', edit);
  await tick();
  assert.equal(queue.size(), 1);
});
