import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Requests } from '../src/core/requests.ts';

test('the last three requests of each session are kept apart, oldest first', () => {
  const r = new Requests();
  for (const p of ['one', 'two', 'three', 'four']) r.add('a', p);
  r.add('b', ' other ');
  assert.deepEqual(r.recent('a'), ['two', 'three', 'four']);
  assert.deepEqual(r.recent('b'), ['other']);
  assert.deepEqual(r.recent('c'), []);
});

test('long requests are cut, empty ones skipped, and old sessions dropped', () => {
  const r = new Requests();
  r.add('a', '  ');
  assert.deepEqual(r.recent('a'), []);
  r.add('a', 'x'.repeat(5000));
  assert.equal(r.recent('a')[0]!.length, 1500);
  for (let i = 0; i < 20; i++) {
    r.add('a', 'still here');
    r.add(`s${i}`, 'p');
  }
  assert.deepEqual(r.recent('s0'), []);
  assert.equal(r.recent('a').length, 3);
  assert.equal(r.recent('s19').length, 1);
});
