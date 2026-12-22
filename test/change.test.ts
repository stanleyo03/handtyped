import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLines, diffLines, parseHookInput, type ToolCall } from '../src/core/change.ts';

const edit = (oldString: string, newString: string, replaceAll = false): ToolCall => ({
  tool: 'Edit', path: '/p/a.ts', oldString, newString, replaceAll,
});
const write = (content: string): ToolCall => ({ tool: 'Write', path: '/p/a.ts', content });
const show = (r: ReturnType<typeof buildLines>) =>
  r?.lines.map((l) => ({ context: ' ', removed: '-', added: '+' })[l.kind] + l.text);

test('Edit shows removed and added lines with context and line numbers', () => {
  const r = buildLines(edit('two', 'TWO'), 'one\ntwo\nthree\n');
  assert.deepEqual(r, {
    occurrences: 1,
    lines: [
      { kind: 'context', text: 'one', oldNo: 1, newNo: 1 },
      { kind: 'removed', text: 'two', oldNo: 2 },
      { kind: 'added', text: 'TWO', newNo: 2 },
      { kind: 'context', text: 'three', oldNo: 3, newNo: 3 },
    ],
  });
});

test('Edit starting mid-line shows whole lines', () => {
  assert.deepEqual(show(buildLines(edit('1', '2'), 'let a = 1;\n')), ['-let a = 1;', '+let a = 2;']);
});

test('Write of a new file adds every line', () => {
  assert.deepEqual(show(buildLines(write('a\nb\n'), null)), ['+a', '+b']);
});

test('Write over an existing file shows only the differences', () => {
  assert.deepEqual(show(buildLines(write('a\nX\nc\n'), 'a\nb\nc\n')), [' a', '-b', '+X', ' c']);
});

test('context is limited to three lines around each hunk', () => {
  const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join('\n');
  const after = before.replace('l2\n', 'L2\n').replace('l18\n', 'L18\n');
  assert.deepEqual(show(buildLines(write(after), before)), [
    ' l1', '-l2', '+L2', ' l3', ' l4', ' l5',
    ' l15', ' l16', ' l17', '-l18', '+L18', ' l19', ' l20',
  ]);
});

test('CRLF files match LF edits and show no spurious changes', () => {
  assert.deepEqual(show(buildLines(edit('a\nb', 'a\nB'), 'a\r\nb\r\nc\r\n')), [' a', '-b', '+B', ' c']);
  assert.deepEqual(show(buildLines(write('a\nb\n'), 'a\r\nb\r\n')), []);
});

test('replacement patterns in new_string are literal', () => {
  assert.deepEqual(show(buildLines(edit('x', '$& $1'), 'x\n')), ['-x', '+$& $1']);
});

test('replace_all shows the first place and counts the rest', () => {
  const r = buildLines(edit('x', 'y', true), 'x\nq\nx\nx\n');
  assert.equal(r?.occurrences, 3);
  assert.deepEqual(show(r), ['-x', '+y', ' q', ' x', ' x']);
});

test('edits Claude Code itself will refuse give null', () => {
  assert.equal(buildLines(edit('zzz', 'y'), 'x\n'), null);
  assert.equal(buildLines(edit('x', 'y'), 'x\nx\n'), null);
  assert.equal(buildLines(edit('x', 'y'), null), null);
});

test('empty old_string creates a file', () => {
  assert.deepEqual(show(buildLines(edit('', 'a\nb'), null)), ['+a', '+b']);
  assert.deepEqual(show(buildLines(edit('', 'a'), '\n')), ['-', '+a']);
  assert.equal(buildLines(edit('', 'a'), 'existing\n'), null);
});

test('diffLines keeps unchanged lines between separate edits', () => {
  assert.deepEqual(diffLines(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'y']).map((l) => l.kind[0] + l.text), [
    'ca', 'rb', 'ax', 'cc', 'rd', 'ay',
  ]);
});

test('very large rewrites stay fast by replacing the whole middle', () => {
  const a = Array.from({ length: 6000 }, (_, i) => `a${i}`);
  const b = Array.from({ length: 6000 }, (_, i) => `b${i}`);
  assert.equal(diffLines(a, b).length, 12_000);
});

test('parseHookInput reads Edit and Write', () => {
  const base = { session_id: 's', cwd: '/p' };
  assert.deepEqual(
    parseHookInput({ ...base, tool_name: 'Edit', tool_input: { file_path: '/p/a', old_string: 'a', new_string: 'b' } }),
    { sessionId: 's', cwd: '/p', call: { tool: 'Edit', path: '/p/a', oldString: 'a', newString: 'b', replaceAll: false } },
  );
  assert.deepEqual(parseHookInput({ ...base, tool_name: 'Write', tool_input: { file_path: '/p/a', content: '' } }), {
    sessionId: 's', cwd: '/p', call: { tool: 'Write', path: '/p/a', content: '' },
  });
});

test('parseHookInput rejects malformed input and other tools', () => {
  const ok = { session_id: 's', cwd: '/p', tool_name: 'Write', tool_input: { file_path: '/p/a', content: 'x' } };
  for (const bad of [
    null, 'x', [], {},
    { ...ok, session_id: 1 },
    { ...ok, tool_name: 'Bash' },
    { ...ok, tool_input: null },
    { ...ok, tool_input: { file_path: '/p/a' } },
    { ...ok, tool_input: { file_path: 3, content: 'x' } },
    { ...ok, tool_name: 'Edit', tool_input: { file_path: '/p/a', old_string: 'a' } },
  ]) assert.equal(parseHookInput(bad), null, JSON.stringify(bad));
});
