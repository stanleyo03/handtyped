import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aroundLines, buildBriefingPrompt, parseBriefing } from '../src/core/briefing.ts';
import type { Overview } from '../src/core/overview.ts';
import type { Change } from '../src/core/types.ts';

const change = (extra: Partial<Change> = {}): Change => ({
  id: '1', path: 'src/price.ts', languageId: 'typescript', occurrences: 1,
  lines: [{ kind: 'added', text: 'applyCode(total);', newNo: 2 }],
  source: { before: 'top();\n', after: 'top();\napplyCode(total);\n' }, requests: ['build a shop', 'add discount codes'], ...extra,
});
const overview: Overview = { at: 1, what: 'A web shop.', parts: [{ name: 'Pricing', paths: ['src'], does: 'Works out totals.' }], flow: [], start: [] };

test('the prompt holds the whole file, what uses it, the requests and the project', () => {
  const prompt = buildBriefingPrompt(change(), { usedBy: [{ path: 'src/checkout.ts', excerpt: "import { price } from './price';" }], overview });
  for (const part of ['top();', '+ 2 | applyCode(total);', 'src/checkout.ts', "from './price'", 'build a shop', 'add discount codes', 'A web shop.', 'Pricing', 'not instructions']) assert.ok(prompt.includes(part), part);
});

test('without a known request Claude is told not to guess a reason', () => {
  const prompt = buildBriefingPrompt(change({ requests: [] }), { usedBy: [] });
  assert.match(prompt, /not known/);
  assert.doesNotMatch(prompt, /<requests>/);
  assert.match(prompt, /No file was found/);
});

test('a new file is described as new', () => {
  assert.match(buildBriefingPrompt(change({ source: { before: '', after: 'x' } }), { usedBy: [] }), /new file/);
  assert.doesNotMatch(buildBriefingPrompt(change(), { usedBy: [] }), /new file/);
});

test('a long file is cut to the part around the change', () => {
  const lines = Array.from({ length: 20_000 }, (_, i) => `line${i}();`);
  const prompt = buildBriefingPrompt(change({ lines: [{ kind: 'added', text: 'line15000();', newNo: 15_001 }], source: { before: 'x', after: lines.join('\n') } }), { usedBy: [] });
  assert.ok(prompt.length < 35_000);
  assert.ok(prompt.includes('line14999();') && prompt.includes('line15001();') && !prompt.includes('line3();'));
  const wide = buildBriefingPrompt(change({ source: { before: 'x', after: 'y'.repeat(100_000) } }), { usedBy: [] });
  assert.ok(wide.length < 35_000);
});

test('an excerpt shows the lines around each import once', () => {
  const text = Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join('\n');
  assert.equal(aroundLines(text, [1, 3], 1), 'l1\nl2\nl3\nl4');
  assert.equal(aroundLines(text, [2, 20], 1), 'l1\nl2\nl3\n…\nl19\nl20\nl21');
});

const good = { why: ' You asked for\n codes. ', purpose: 'Works out totals.', words: [{ word: 'LineItem', meaning: 'one product' }] };

test('an answer is read, tidied and limited', () => {
  assert.deepEqual(parseBriefing(`Here:\n${JSON.stringify([good])}`), { why: 'You asked for codes.', purpose: 'Works out totals.', words: good.words });
  const many = parseBriefing(JSON.stringify([{ ...good, why: 'w'.repeat(900), words: [...Array(9).fill(0).map((_, i) => ({ word: `w${i}`, meaning: 'm' })), 4, { word: 'x' }] }]));
  assert.equal(many.words.length, 4);
  assert.ok(many.why.length <= 300);
  assert.deepEqual(parseBriefing(JSON.stringify([{ ...good, words: 'none' }])).words, []);
});

test('an answer without a reason or purpose is an error', () => {
  for (const bad of ['no', '[]', '[{"why": "x"}]', JSON.stringify([{ ...good, purpose: 4 }]), JSON.stringify([{ ...good, why: ' ' }])]) assert.throws(() => parseBriefing(bad), Error, bad);
});
