import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeComment, buildCommentPrompt, CommentStore, parseComments } from '../src/core/comments.ts';
import type { Change, DiffLine } from '../src/core/types.ts';

const change = (lines?: DiffLine[], id = '1'): Change => ({
  id, path: 'cart.rs', languageId: 'rust', occurrences: 1,
  lines: lines ?? [
    { kind: 'context', text: 'near', oldNo: 9, newNo: 9 },
    { kind: 'removed', text: 'gone', oldNo: 10 },
    { kind: 'added', text: 'let a = 1;', newNo: 10, auto: false },
    { kind: 'added', text: '}', newNo: 11, auto: false },
  ],
});

test('the prompt shows numbered new code and differs by level', () => {
  const p = buildCommentPrompt(change(), 'default');
  for (const part of ['cart.rs', '9 | near', '10 | let a = 1;', '"line"']) assert.ok(p.includes(part), part);
  assert.ok(!p.includes('gone'));
  const v = buildCommentPrompt(change(), 'verbose');
  assert.notEqual(p, v);
  assert.match(v, /new to rust/);
});

test('a very large change sends only what is typed and its surroundings', () => {
  const lines: DiffLine[] = Array.from({ length: 5000 }, (_, i) => ({ kind: 'added', text: `l${i}_`, newNo: i + 1, auto: i !== 2500 }));
  const p = buildCommentPrompt(change(lines), 'default');
  assert.ok(p.includes('l2500_') && p.includes('l2495_'));
  assert.ok(!p.includes('l0_') && !p.includes('l4000_'));
});

test('answers become comments on the right lines, in order', () => {
  const expected = [{ line: 2, text: 'one' }, { line: 3, text: 'two' }];
  const json = '[{"line":11,"text":" two "},{"line":10,"text":"one"}]';
  assert.deepEqual(parseComments(json, change()), expected);
  assert.deepEqual(parseComments('Sure [ok]:\n```json\n' + json + '\n```\nDone.', change()), expected);
  assert.deepEqual(parseComments('[]', change()), []);
});

test('comments that do not fit the change are dropped', () => {
  const list = [
    { line: 9, text: 'context' }, { line: 99, text: 'nowhere' }, { line: 10, text: 'kept' }, { line: 10, text: 'again' },
    null, { line: '11', text: 'bad' }, { line: 11 }, { line: 11, text: '  ' },
  ];
  assert.deepEqual(parseComments(JSON.stringify(list), change()), [{ line: 2, text: 'kept' }]);
});

test('long comments are shortened and line breaks removed', () => {
  const [c] = parseComments(JSON.stringify([{ line: 10, text: 'a\nb ' + 'x'.repeat(500) }]), change());
  assert.equal(c!.text.length, 300);
  assert.ok(c!.text.startsWith('a b x') && c!.text.endsWith('…'));
});

test('an answer without a usable list is an error', () => {
  for (const bad of ['', 'I cannot do that.', '[{"line":10,', '{"line":10}', '[{"line":99,"text":"x"}]']) {
    assert.throws(() => parseComments(bad, change()), bad);
  }
});

test('answers are kept per change and level, but failures are not', async () => {
  let calls = 0;
  let fail = true;
  const store = new CommentStore(async () => {
    calls++;
    if (fail) throw new Error('offline');
    return '[]';
  });
  await assert.rejects(store.get(change(), 'default'), /offline/);
  fail = false;
  await store.get(change(), 'default');
  await store.get(change(), 'default');
  assert.equal(calls, 2);
  await store.get(change(), 'verbose');
  await store.get(change(undefined, '2'), 'default');
  assert.equal(calls, 4);
});

test('forget cancels work in progress and later requests still work', async () => {
  const signals: AbortSignal[] = [];
  const store = new CommentStore((_prompt, signal) => {
    signals.push(signal);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  });
  const first = store.get(change(), 'default');
  store.forget();
  await assert.rejects(first, /aborted/);
  void store.get(change(), 'default').catch(() => {});
  assert.deepEqual(signals.map((s) => s.aborted), [true, false]);
  store.forget();
});

test('brackets in the prose around the list do not hide it', () => {
  const list = '[{"line":10,"text":"uses a[0] and \\"]\\""}]';
  const expected = [{ line: 2, text: 'uses a[0] and "]"' }];
  assert.deepEqual(parseComments('The empty array `[]` matters.\n' + list, change()), expected);
  assert.deepEqual(parseComments(list + '\nI skipped arr[{i}] here.', change()), expected);
  assert.throws(() => parseComments('About `[]`:\n[{"line":10,', change()));
});

test('the comment to highlight is the latest one at or above the line being typed', () => {
  const comments = [{ line: 2, text: 'a' }, { line: 5, text: 'b' }];
  assert.deepEqual([0, 2, 4, 5, 9].map((line) => activeComment(comments, line)), [-1, 0, 0, 1, 1]);
  assert.equal(activeComment([], 3), -1);
});

test('comments are asked to be short', () => {
  assert.match(buildCommentPrompt(change(), 'default'), /under 120 characters/);
  assert.match(buildCommentPrompt(change(), 'verbose'), /under 160 characters/);
});
