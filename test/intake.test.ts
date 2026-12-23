import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { createHandler } from '../src/core/intake.ts';
import { DEFAULTS, type Preferences } from '../src/core/preferences.ts';
import { ChangeQueue } from '../src/core/queue.ts';

function setup(t: TestContext, exclude: string[] = [], preferences: Partial<Preferences> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handtyped-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const queue = new ChangeQueue();
  const handle = createHandler({ queue, folders: () => [root], preferences: () => ({ ...DEFAULTS, exclude, ...preferences }) });
  const send = (tool_name: string, tool_input: object) =>
    handle({ session_id: 's', cwd: root, tool_name, tool_input }, new AbortController().signal);
  return { root, queue, send, handle, file: path.join(root, 'src', 'a.ts') };
}
const tick = () => new Promise((r) => setTimeout(r, 30));
/** Waits for a change to arrive, however busy the computer is. */
const queued = async (queue: ChangeQueue) => {
  for (const end = Date.now() + 5000; queue.size() === 0 && Date.now() < end; ) await tick();
};

test('a code change is queued with a readable path and boilerplate marked', async (t) => {
  const { queue, send, file } = setup(t);
  const decision = send('Write', { file_path: file, content: "import a from 'a';\ngo();\n" });
  await queued(queue);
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
  await queued(queue);
  queue.reject(queue.current()!.id, 'use a map');
  assert.deepEqual(await decision, {
    type: 'deny', reason: 'The user rejected this change in Handtyped. Their reason: use a map',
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
  await queued(queue);
  queue.complete(queue.current()!.id);
  await first;
  assert.deepEqual(await send('Edit', edit), { type: 'allow' });
  fs.writeFileSync(file_path, 'a\nmore\n');
  void send('Edit', edit);
  await queued(queue);
  assert.equal(queue.size(), 1);
});

// Claude Code checks an edit before running hooks, so one that reaches us would be applied.
test('an edit Handtyped cannot match is blocked, not let through untyped', async (t) => {
  const { root, queue, send } = setup(t);
  const file_path = path.join(root, 'q.ts');
  fs.writeFileSync(file_path, 'say(“hi”);\n');
  const decision = await send('Edit', { file_path, old_string: 'say("hi");', new_string: 'say("yo");' });
  assert.equal(decision.type, 'deny');
  assert.match(decision.type === 'deny' ? decision.reason : '', /exact/);
  assert.equal(queue.size(), 0);
});

test('UTF-16 files and byte order marks are read correctly', async (t) => {
  const { root, queue, send } = setup(t);
  for (const [name, bytes] of [
    ['utf16.ts', Buffer.from('\ufeffa();\r\n', 'utf16le')],
    ['bom.ts', Buffer.from('\ufeffa();\r\n')],
  ] as const) {
    const file_path = path.join(root, name);
    fs.writeFileSync(file_path, bytes);
    void send('Edit', { file_path, old_string: 'a();', new_string: 'b();' });
    await queued(queue);
    const change = queue.current()!;
    assert.deepEqual(change.lines.map((l) => l.text), ['a();', 'b();'], name);
    queue.complete(change.id);
  }
});

test('code below a long docstring still has to be typed', async (t) => {
  const { root, queue, send } = setup(t);
  const file_path = path.join(root, 'f.py');
  const doc = ['def f(x):', '    """Sum.', '', '    Args:', '        x: a', '    Returns:', '        a sum', '    """'];
  fs.writeFileSync(file_path, [...doc, '    return x', ''].join('\n'));
  void send('Edit', { file_path, old_string: '    return x', new_string: '    y = x + 1\n    return y' });
  await queued(queue);
  const added = queue.current()!.lines.filter((l) => l.kind === 'added');
  assert.deepEqual(added.map((l) => l.auto), [false, false]);
});

test('a relative path is resolved against where Claude is working', async (t) => {
  const { queue, send } = setup(t);
  void send('Write', { file_path: 'src/a.ts', content: 'go();' });
  await queued(queue);
  assert.equal(queue.current()?.path, 'src/a.ts');
});

test('shell commands that write code are blocked and Claude is told what to use instead', async (t) => {
  const { queue, send } = setup(t, ['*.md']);
  const decision = await send('Bash', { command: "cat > index.html <<'EOF'\nhi\nEOF" });
  assert.equal(decision.type, 'deny');
  assert.match(decision.type === 'deny' ? decision.reason : '', /index\.html.*Write or Edit tool/s);
  assert.equal(queue.size(), 0);
});

test('other shell commands are left alone', async (t) => {
  const { send } = setup(t, ['*.md']);
  for (const command of [
    'npm test', 'echo hi > notes.md', 'npm test > test.log', 'echo x > .git/info/exclude',
    `echo x > "${os.tmpdir().replaceAll('\\', '/')}/x.ts"`,
  ]) assert.deepEqual(await send('Bash', { command }), { type: 'pass' }, command);
  assert.equal((await send('Bash', { command: 3 })).type, 'deny');
});

test('preferences decide what is typed', async (t) => {
  const { queue, send, file } = setup(t, [], {
    maxLines: 1, fillIn: { ...DEFAULTS.fillIn, imports: false, semicolons: true },
  });
  void send('Write', { file_path: file, content: "import 'a';\ngo();\nstop();\n" });
  await queued(queue);
  const change = queue.current()!;
  assert.deepEqual(change.lines.map((l) => !!l.auto), [false, true, true]);
  assert.equal(change.filled, ';');
  assert.deepEqual(change.limit, { typed: 1, total: 3 });
});

test('no limit is reported when every line is typed', async (t) => {
  const { queue, send, file } = setup(t, [], { maxLines: 5 });
  void send('Write', { file_path: file, content: 'go();' });
  await queued(queue);
  assert.equal(queue.current()!.limit, undefined);
});

test('while snoozed, edits and shell writes are left to Claude Code', async (t) => {
  const { root, queue, file } = setup(t);
  let snoozed = true;
  const handle = createHandler({ queue, folders: () => [root], preferences: () => DEFAULTS, snoozed: () => snoozed });
  const send = (tool_name: string, tool_input: object) =>
    handle({ session_id: 's', cwd: root, tool_name, tool_input }, new AbortController().signal);
  assert.deepEqual(await send('Write', { file_path: file, content: 'go();' }), { type: 'pass' });
  assert.deepEqual(await send('Bash', { command: 'echo "x" > a.ts' }), { type: 'pass' });
  snoozed = false;
  assert.equal((await send('Bash', { command: 'echo "x" > a.ts' })).type, 'deny');
  // Snoozed while the file is still being read.
  const late = send('Write', { file_path: file, content: 'go();' });
  snoozed = true;
  assert.deepEqual(await late, { type: 'pass' });
  assert.equal(queue.size(), 0);
});

test('the whole file is kept for colouring, before and after the change', async (t) => {
  const { root, queue, send } = setup(t);
  const file = path.join(root, 'b.ts');
  fs.writeFileSync(file, 'one();\r\ntwo();\r\n');
  void send('Edit', { file_path: file, old_string: 'two', new_string: 'three' });
  await queued(queue);
  assert.deepEqual(queue.current()!.source, { before: 'one();\ntwo();', after: 'one();\nthree();' });
});

test('a change carries what its own session asked for, even while snoozed', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handtyped-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const queue = new ChangeQueue();
  let snoozed = true;
  const handle = createHandler({ queue, folders: () => [root], preferences: () => DEFAULTS, snoozed: () => snoozed });
  const { signal } = new AbortController();
  const ask = (session_id: unknown, prompt: unknown) => handle({ session_id, cwd: root, hook_event_name: 'UserPromptSubmit', prompt }, signal);
  assert.deepEqual(await ask('a', 'add discounts'), { type: 'pass' });
  snoozed = false;
  for (const [session, prompt] of [['b', 'fix the header'], [4, 'x'], ['a', { text: 'x' }]]) assert.deepEqual(await ask(session, prompt), { type: 'pass' });
  void handle({ session_id: 'a', cwd: root, tool_name: 'Write', tool_input: { file_path: 'a.ts', content: 'go();' } }, signal);
  await queued(queue);
  const change = queue.current()!;
  assert.deepEqual(change.requests, ['add discounts']);
  assert.equal(change.folder, root);
  queue.complete(change.id);
});
