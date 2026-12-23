import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { addHook, hasHook } from '../src/core/hookConfig.ts';
import type { Decision } from '../src/core/queue.ts';
import { startServer } from '../src/server.ts';

const HOOK = path.resolve('src/hook/handtyped-hook.ts');
const OFFLINE = /Open this project in VS Code with Handtyped enabled, or run Handtyped: Disable for This Workspace/;

function setup(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handtyped-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, 'project');
  fs.mkdirSync(project);
  return { home, project, instanceDir: path.join(home, '.handtyped', 'instances') };
}

async function serve(t: TestContext, s: ReturnType<typeof setup>, handle: (raw: unknown, signal: AbortSignal) => Promise<Decision>) {
  const server = await startServer({ folders: [s.project], instanceDir: s.instanceDir, handle });
  t.after(() => server.dispose());
  const file = path.join(s.instanceDir, fs.readdirSync(s.instanceDir).find((f) => f === `${process.pid}.json`)!);
  const { token } = JSON.parse(fs.readFileSync(file, 'utf8')) as { token: string };
  return { ...server, token, file };
}

function hook(s: ReturnType<typeof setup>, stdin: string, script = HOOK) {
  const child = spawn(process.execPath, [script], {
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

const BUILT_HOOK = path.resolve('dist/handtyped-hook.mjs');
const EXTENSION_ID = 'stanleyo03.handtyped';

/** The hook as it is set up in a project, with the extension installed in its own folder. */
function installed(t: TestContext) {
  const s = setup(t);
  const extensions = path.join(s.home, 'extensions');
  const addVersion = (version: string) => {
    const folder = path.join(extensions, `${EXTENSION_ID}-${version}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'package.json'), '{}');
    return folder;
  };
  const folder = addVersion('0.1.0');
  const script = path.join(s.home, 'handtyped-hook.mjs');
  fs.copyFileSync(BUILT_HOOK, script);
  fs.writeFileSync(path.join(s.home, 'installed.json'), JSON.stringify({ id: EXTENSION_ID, folder }));
  const settings = path.join(s.project, '.claude', 'settings.local.json');
  fs.mkdirSync(path.dirname(settings));
  fs.writeFileSync(settings, addHook('{"model":"opus"}', script));
  const markRemoved = (...versions: string[]) =>
    fs.writeFileSync(
      path.join(extensions, '.obsolete'),
      JSON.stringify(Object.fromEntries(versions.map((v) => [`${EXTENSION_ID}-${v}`, true]))),
    );
  const edit = () => hook(s, input(path.join(s.project, 'a.ts')), script).done;
  return { ...s, folder, script, settings, addVersion, markRemoved, edit };
}

test('hook still blocks while the extension is installed and VS Code is closed', async (t) => {
  const s = installed(t);
  assert.match((await s.edit()).output!.permissionDecisionReason!, OFFLINE);
  assert.ok(hasHook(fs.readFileSync(s.settings, 'utf8')));
});

test('hook steps aside and removes itself once the extension is uninstalled', async (t) => {
  const s = installed(t);
  fs.rmSync(s.folder, { recursive: true });
  assert.deepEqual(await s.edit(), { code: 0, output: null });
  assert.deepEqual(JSON.parse(fs.readFileSync(s.settings, 'utf8')), { model: 'opus' });
});

test('an extension VS Code has marked for removal counts as uninstalled', async (t) => {
  const s = installed(t);
  s.markRemoved('0.1.0');
  assert.deepEqual(await s.edit(), { code: 0, output: null });
});

test('updating the extension is not mistaken for uninstalling it', async (t) => {
  const s = installed(t);
  s.addVersion('0.2.0');
  s.markRemoved('0.1.0');
  assert.match((await s.edit()).output!.permissionDecisionReason!, OFFLINE);
  fs.rmSync(s.folder, { recursive: true });
  assert.match((await s.edit()).output!.permissionDecisionReason!, OFFLINE);
});

test('after uninstalling, edits work even if the settings cannot be cleaned up', async (t) => {
  const s = installed(t);
  fs.rmSync(s.folder, { recursive: true });
  fs.writeFileSync(s.settings, '{ broken');
  assert.deepEqual(await s.edit(), { code: 0, output: null });
  assert.equal(fs.readFileSync(s.settings, 'utf8'), '{ broken');
});

test('after uninstalling, shell commands work and sessions start without instructions', async (t) => {
  const s = installed(t);
  fs.rmSync(s.folder, { recursive: true });
  const shell = JSON.stringify({ cwd: s.project, tool_name: 'Bash', tool_input: { command: 'echo x > a.ts' } });
  const start = JSON.stringify({ cwd: s.project, hook_event_name: 'SessionStart' });
  assert.deepEqual(await hook(s, shell, s.script).done, { code: 0, output: null });
  assert.deepEqual(await hook(s, start, s.script).done, { code: 0, output: null });
});

const promptInput = (cwd: string, prompt = 'add discounts') => JSON.stringify({ session_id: 's', cwd, hook_event_name: 'UserPromptSubmit', prompt });

test('hook hands over what the user asked for, and prints nothing', async (t) => {
  const s = setup(t);
  const seen: unknown[] = [];
  await serve(t, s, async (raw) => (seen.push(raw), { type: 'pass' }));
  const result = await hook(s, promptInput(s.project)).done;
  assert.deepEqual([result.code, result.output], [0, null]);
  assert.equal((seen[0] as { prompt: string }).prompt, 'add discounts');
});

test('a window with only part of the project open is told too', async (t) => {
  const s = setup(t);
  const seen: unknown[] = [];
  const server = await serve(t, s, async (raw) => (seen.push(raw), { type: 'pass' }));
  await server.setFolders([path.join(s.project, 'web')]);
  await hook(s, promptInput(s.project)).done;
  assert.equal(seen.length, 1);
});

test('a prompt goes ahead when VS Code is closed, hanging or refusing', async (t) => {
  const s = setup(t);
  assert.deepEqual(await hook(s, promptInput(s.project)).done, { code: 0, output: null });
  let answer: () => Promise<Decision> = async () => ({ type: 'deny', reason: 'no' });
  await serve(t, s, () => answer());
  assert.deepEqual(await hook(s, promptInput(s.project)).done, { code: 0, output: null });
  answer = () => new Promise(() => {});
  const from = Date.now();
  assert.deepEqual(await hook(s, promptInput(s.project)).done, { code: 0, output: null });
  assert.ok(Date.now() - from < 4000);
});

test('after uninstalling, prompts go ahead and the hook removes itself', async (t) => {
  const s = installed(t);
  s.markRemoved('0.1.0');
  assert.deepEqual(await hook(s, promptInput(s.project), s.script).done, { code: 0, output: null });
  assert.equal(hasHook(fs.readFileSync(s.settings, 'utf8')), false);
});
