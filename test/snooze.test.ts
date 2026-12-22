import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Snooze } from '../src/core/snooze.ts';

test('snooze ends by the clock, however long the computer slept', () => {
  let now = 1000;
  const s = new Snooze(() => now);
  assert.equal(s.active(), false);
  s.start(500);
  assert.deepEqual([s.active(), s.until()], [true, 1500]);
  now = 1499;
  assert.equal(s.active(), true);
  now = 99_999;
  assert.deepEqual([s.active(), s.until()], [false, null]);
});

test('snooze without an end lasts until it is stopped', () => {
  const s = new Snooze(() => 1e15);
  s.start(null);
  assert.deepEqual([s.active(), s.until()], [true, null]);
  s.stop();
  assert.equal(s.active(), false);
});
