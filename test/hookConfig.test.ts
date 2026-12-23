import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addHook, hasHook, removeHook } from '../src/core/hookConfig.ts';

const SCRIPT = '/store/handtyped-hook.mjs';
const ours = (script = SCRIPT) => ({
  matcher: 'Edit|Write',
  hooks: [{
    type: 'command', command: 'node', args: [script], timeout: 14400, onFailure: 'block',
    statusMessage: 'Waiting for you to type this change in VS Code',
  }],
});

const shell = (script = SCRIPT) => ({
  matcher: 'Bash|PowerShell',
  hooks: [{ type: 'command', command: 'node', args: [script], timeout: 30, onFailure: 'block' }],
});
const session = (script = SCRIPT) => ({ hooks: [{ type: 'command', command: 'node', args: [script], timeout: 30 }] });

const prompt = (script = SCRIPT) => ({ hooks: [{ type: 'command', command: 'node', args: [script], timeout: 5 }] });

test('adds the hook to missing or empty settings', () => {
  for (const json of [null, '', '{}']) {
    assert.deepEqual(JSON.parse(addHook(json, SCRIPT)), { hooks: { PreToolUse: [ours(), shell()], SessionStart: [session()], UserPromptSubmit: [prompt()] } });
  }
});

test('keeps other settings and hooks', () => {
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'x' }] };
  const before = { model: 'opus', hooks: { Stop: [other], PreToolUse: [other] } };
  const added = addHook(JSON.stringify(before), SCRIPT);
  assert.deepEqual(JSON.parse(added), {
    model: 'opus', hooks: { Stop: [other], PreToolUse: [other, ours(), shell()], SessionStart: [session()], UserPromptSubmit: [prompt()] },
  });
  assert.deepEqual(JSON.parse(removeHook(added)), before);
});

test('adding again replaces the old entry', () => {
  const twice = addHook(addHook(null, 'C:\\old\\handtyped-hook.mjs'), SCRIPT);
  assert.deepEqual(JSON.parse(twice).hooks, { PreToolUse: [ours(), shell()], SessionStart: [session()], UserPromptSubmit: [prompt()] });
});

test('removing keeps a hook the user added to the same group', () => {
  const mine = { type: 'command', command: 'fmt' };
  const group = { ...ours(), hooks: [...ours().hooks, mine] };
  const out = JSON.parse(removeHook(JSON.stringify({ hooks: { PreToolUse: [group] } })));
  assert.deepEqual(out.hooks.PreToolUse, [{ matcher: 'Edit|Write', hooks: [mine] }]);
});

test('removing the only hook leaves no empty sections', () => {
  assert.deepEqual(JSON.parse(removeHook(addHook('{"a":1}', SCRIPT))), { a: 1 });
});

test('settings that are not valid are refused rather than overwritten', () => {
  for (const bad of ['{', '[]', '"x"', '{"hooks":[]}', '{"hooks":{"PreToolUse":{}}}']) {
    assert.throws(() => addHook(bad, SCRIPT), /settings\.local\.json/, bad);
    assert.throws(() => removeHook(bad), /settings\.local\.json/, bad);
  }
});

test('hasHook tells enabled projects from others', () => {
  assert.equal(hasHook(addHook(null, SCRIPT)), true);
  assert.equal(hasHook(JSON.stringify({ hooks: { PreToolUse: [ours()] } })), true);
  assert.equal(hasHook('{"hooks":{"PreToolUse":[{"hooks":[{"command":"x"}]}]}}'), false);
  assert.equal(hasHook('{}'), false);
});

test('a hook from when the extension was called TypeCode is replaced, not kept beside the new one', () => {
  const old = addHook(null, SCRIPT).replaceAll('handtyped-hook.mjs', 'typecode-hook.mjs');
  assert.ok(hasHook(old));
  assert.equal(addHook(old, SCRIPT), addHook(null, SCRIPT));
  assert.deepEqual(JSON.parse(removeHook(old)), JSON.parse(removeHook(addHook(null, SCRIPT))));
});
