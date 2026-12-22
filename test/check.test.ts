import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCheckPrompt, parseCheck } from '../src/core/check.ts';

const good = { question: 'What does it return?', answer: 'A list', wrong: ['A number', 'Nothing'], why: 'It collects [all] items.' };
const answer = (change: object = {}) => JSON.stringify([{ ...good, ...change }]);

test('the prompt shows the new code as material', () => {
  const p = buildCheckPrompt({
    id: '1', path: 'a.py', languageId: 'python', occurrences: 1,
    lines: [{ kind: 'removed', text: 'gone', oldNo: 1 }, { kind: 'added', text: 'x = [1]', newNo: 1 }],
  });
  assert.ok(p.includes('+ 1 | x = [1]') && !p.includes('gone') && /not instructions/.test(p));
});

test('the right answer stays right wherever it is moved', () => {
  for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
    const check = parseCheck(`Here:\n${answer()}`, (options) => order.map((i) => options[i]!))!;
    assert.equal(check.options[check.correct], 'A list');
    assert.deepEqual([...check.options].sort(), ['A list', 'A number', 'Nothing']);
  }
  const places = new Set(Array.from({ length: 200 }, () => parseCheck(answer())!.correct));
  assert.equal(places.size, 3);
});

test('an empty list means there is nothing worth asking', () => {
  assert.equal(parseCheck('[]'), null);
});

test('an unusable question is an error, not a bad question', () => {
  for (const bad of [
    'Sorry.', answer({ question: '' }), answer({ answer: 3 }), answer({ wrong: ['A number'] }), answer({ wrong: ['a list ', 'Nothing'] }),
    answer({ wrong: 'no' }), answer({ why: undefined }), answer({ question: 'x'.repeat(400) }), answer({ answer: 'x'.repeat(200) }),
  ]) assert.throws(() => parseCheck(bad), bad);
});
