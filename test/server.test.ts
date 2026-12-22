import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Decision } from '../src/core/queue.ts';
import { startServer } from '../src/server.ts';

const HOOK = path.resolve('src/hook/typecode-hook.ts');
const OFFLINE = /Open this project in VS Code with TypeCode enabled, or run TypeCode: Disable for This Workspace/;

function setup(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'typecode-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, 'project');
  fs.mkdirSync(project);
  return { home, project, instanceDir: path.join(home, '.typecode', 'instances') };
}

async function serve(t: TestContext, s: ReturnType<typeof setup>, handle: (raw: unknown, signal: AbortSignal) => Promise<Decision>) {
  const server = await startServer({ folders: [s.project], instanceDir: s.instanceDir, handle });
  t.after(() => server.dispose());
  const file = path.join(s.instanceDir, fs.readdirSync(s.instanceDir).find((f) => f === `${process.pid}.json`)!);
  const { token } = JSON.parse(fs.readFileSync(file, 'utf8')) as { token: string };
  return { ...server, token, file };
}

function hook(s: ReturnType<typeof setup>, stdin: string) {
  const child = spawn(process.execPath, [HOOK], {
    env: { ...process.env, HOME: s.home, USERPROFILE: s.home, CLAUDE_PROJECT_DIR: s.project },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stdin.end(stdin);
  const done = once(child, 'close').then(([code]) => ({
    code: code as number,
    output: out ? (JSON.parse(out).hookSpecificOutput as Record<string, string>) : null,
  }));
  return { child, done };
}

const input = (file: string) =>
  JSON.stringify({ session_id: 's', cwd: '/', tool_name: 'Write', tool_input: { file_path: file, content: 'x' } });

test('requests without the right token are refused', async (t) => {
  const { port } = await serve(t, setup(t), async () => assert.fail('must not be handled'));
  for (const headers of [{}, { authorization: 'Bearer wrong' }] as Record<string, string>[]) {
    const res = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers, body: '{}' });
    assert.equal(res.status, 401);
  }
});

test('oversized and malformed bodies are refused', async (t) => {
  const { port, token } = await serve(t, setup(t), async () => assert.fail('must not be handled'));
  const post = (body: string) =>
    fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body });
  assert.equal((await post('{nope')).status, 400);
  assert.equal((await post('x'.repeat(10 * 1024 * 1024 + 1))).status, 413);
});

test('a client that disconnects aborts its request', async (t) => {
  const aborted = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const { port, token } = await serve(t, setup(t), (_raw, signal) => {
    signal.addEventListener('abort', () => aborted.resolve());
    started.resolve();
    return new Promise(() => {});
  });
  const req = http.request({ port, host: '127.0.0.1', method: 'POST', headers: { authorization: `Bearer ${token}` } });
  req.on('error', () => {});
  req.end('{}');
  await started.promise;
  req.destroy();
  await aborted.promise;
});

test('dispose removes the instance file', async (t) => {
  const s = setup(t);
  const server = await serve(t, s, async () => ({ type: 'pass' }));
  await server.dispose();
  assert.equal(fs.existsSync(server.file), false);
});

test('hook reports allow, deny with a reason, and pass', async (t) => {
  const s = setup(t);
  const replies: Decision[] = [{ type: 'allow' }, { type: 'deny', reason: 'use a loop' }, { type: 'pass' }];
  const seen: unknown[] = [];
  await serve(t, s, async (raw) => (seen.push(raw), replies.shift()!));
  const file = path.join(s.project, 'a.ts');
  assert.deepEqual(await hook(s, input(file)).done, {
    code: 0, output: { hookEventName: 'PreToolUse', permissionDecision: 'allow' },
  });
  assert.deepEqual(await hook(s, input(file)).done, {
    code: 0,
    output: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'use a loop' },
  });
  assert.deepEqual(await hook(s, input(file)).done, { code: 0, output: null });
  assert.deepEqual(seen[0], JSON.parse(input(file)));
});

test('hook blocks the edit when no VS Code window has the project open', async (t) => {
  const s = setup(t);
  const { output } = await hook(s, input(path.join(s.project, 'a.ts'))).done;
  assert.equal(output?.permissionDecision, 'deny');
  assert.match(output?.permissionDecisionReason ?? '', OFFLINE);
});

test('hook skips a crashed window and uses the live one', async (t) => {
  const s = setup(t);
  fs.mkdirSync(s.instanceDir, { recursive: true });
  const stale = { port: 1, token: 'x', folders: [s.project] };
  fs.writeFileSync(path.join(s.instanceDir, '1.json'), JSON.stringify(stale));
  fs.writeFileSync(path.join(s.instanceDir, '2.json'), '{broken');
  const file = path.join(s.project, 'a.ts');
  assert.match((await hook(s, input(file)).done).output?.permissionDecisionReason ?? '', OFFLINE);
  await serve(t, s, async () => ({ type: 'allow' }));
  assert.equal((await hook(s, input(file)).done).output?.permissionDecision, 'allow');
});

test('hook blocks the edit when VS Code goes away while waiting', async (t) => {
  const s = setup(t);
  const started = Promise.withResolvers<void>();
  const server = await serve(t, s, () => (started.resolve(), new Promise(() => {})));
  const { done } = hook(s, input(path.join(s.project, 'a.ts')));
  await started.promise;
  await server.dispose();
  assert.match((await done).output?.permissionDecisionReason ?? '', OFFLINE);
});

test('killing the hook aborts the pending change', async (t) => {
  const s = setup(t);
  const started = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  await serve(t, s, (_raw, signal) => {
    signal.addEventListener('abort', () => aborted.resolve());
    started.resolve();
    return new Promise(() => {});
  });
  const { child, done } = hook(s, input(path.join(s.project, 'a.ts')));
  await started.promise;
  child.kill();
  await Promise.all([aborted.promise, done]);
});

test('hook ignores files outside the project', async (t) => {
  const s = setup(t);
  assert.deepEqual(await hook(s, input(path.join(s.home, 'elsewhere.ts'))).done, { code: 0, output: null });
});

test('hook blocks on malformed input', async (t) => {
  const s = setup(t);
  for (const bad of ['', '{', '{"tool_input":{}}']) {
    assert.equal((await hook(s, bad).done).output?.permissionDecision, 'deny');
  }
});

test('a folder added later is found by the hook', async (t) => {
  const s = setup(t);
  const server = await startServer({ folders: [], instanceDir: s.instanceDir, handle: async () => ({ type: 'allow' }) });
  t.after(() => server.dispose());
  const file = path.join(s.project, 'a.ts');
  assert.equal((await hook(s, input(file)).done).output?.permissionDecision, 'deny');
  await server.setFolders([s.project]);
  assert.equal((await hook(s, input(file)).done).output?.permissionDecision, 'allow');
});

const shell = (s: ReturnType<typeof setup>, command: string) =>
  JSON.stringify({ session_id: 's', cwd: s.project, tool_name: 'Bash', tool_input: { command } });

test('hook asks about shell commands only when they write into the project', async (t) => {
  const s = setup(t);
  assert.deepEqual(await hook(s, shell(s, 'npm test')).done, { code: 0, output: null });
  assert.match((await hook(s, shell(s, 'echo x > a.ts')).done).output?.permissionDecisionReason ?? '', OFFLINE);
  await serve(t, s, async () => ({ type: 'deny', reason: 'use Write' }));
  assert.equal((await hook(s, shell(s, 'echo x > a.ts')).done).output?.permissionDecisionReason, 'use Write');
});

test('hook tells Claude how to change code when a session starts', async (t) => {
  const s = setup(t);
  const { output } = await hook(s, JSON.stringify({ session_id: 's', cwd: s.project, hook_event_name: 'SessionStart' })).done;
  assert.equal(output?.hookEventName, 'SessionStart');
  assert.match(output?.additionalContext ?? '', /Write or Edit/);
});
