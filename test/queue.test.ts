import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChangeQueue } from '../src/core/queue.ts';
import type { Change } from '../src/core/types.ts';

const change = (id: string): Change => ({ id, path: '/p/a.ts', languageId: 'typescript', lines: [], occurrences: 1 });
const live = () => new AbortController().signal;

test('changes are handled first in, first out', async () => {
  const q = new ChangeQueue();
  const a = q.add(change('a'), 'ka', live());
  const b = q.add(change('b'), 'kb', live());
  assert.equal(q.current()?.id, 'a');
  assert.equal(q.size(), 2);
  q.complete('a');
  assert.deepEqual(await a, { type: 'allow' });
  assert.equal(q.current()?.id, 'b');
  q.reject('b', 'too clever');
  assert.deepEqual(await b, { type: 'deny', reason: 'too clever' });
  assert.equal(q.current(), undefined);
});

test('aborting removes the change and moves on', async () => {
  const q = new ChangeQueue();
  const c = new AbortController();
  const a = q.add(change('a'), 'ka', c.signal);
  void q.add(change('b'), 'kb', live());
  c.abort();
  assert.deepEqual(await a, { type: 'pass' });
  assert.equal(q.current()?.id, 'b');
});

test('an already aborted request never enters the queue', async () => {
  const q = new ChangeQueue();
  assert.deepEqual(await q.add(change('a'), 'ka', AbortSignal.abort()), { type: 'pass' });
  assert.equal(q.size(), 0);
});

test('a retry of a typed change is allowed at once; a different one is not', async () => {
  const q = new ChangeQueue();
  void q.add(change('a'), 'same', live());
  q.complete('a');
  assert.deepEqual(await q.add(change('b'), 'same', live()), { type: 'allow' });
  void q.add(change('c'), 'file changed since', live());
  assert.equal(q.current()?.id, 'c');
});

test('a rejected change must still be typed if proposed again', () => {
  const q = new ChangeQueue();
  void q.add(change('a'), 'same', live());
  q.reject('a', 'no');
  void q.add(change('b'), 'same', live());
  assert.equal(q.size(), 1);
});

test('release leaves matching changes to Claude Code and keeps the rest', async () => {
  const q = new ChangeQueue();
  const a = q.add({ ...change('a'), path: 'a.css' }, 'ka', live());
  void q.add(change('b'), 'kb', live());
  const c = q.add({ ...change('c'), path: 'c.css' }, 'kc', live());
  q.release((x) => x.path.endsWith('.css'));
  assert.deepEqual([await a, await c], [{ type: 'pass' }, { type: 'pass' }]);
  assert.deepEqual([q.current()?.id, q.size()], ['b', 1]);
});

test('release never brings a matching change to the front', () => {
  const q = new ChangeQueue();
  for (const id of ['a', 'b', 'c']) void q.add(change(id), id, live());
  const fronts: (string | undefined)[] = [];
  q.onChange(() => fronts.push(q.current()?.id));
  q.release((x) => x.id !== 'c');
  q.release(() => false);
  assert.deepEqual(fronts, ['c']);
});

test('listeners hear every change, and unknown ids are ignored', () => {
  const q = new ChangeQueue();
  let calls = 0;
  q.onChange(() => calls++);
  void q.add(change('a'), 'k', live());
  q.complete('nope');
  q.complete('a');
  assert.equal(calls, 2);
});
