import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findWord, plainHover } from '../src/core/hover.ts';

test('only a single identifier can be looked up', () => {
  const code = 'let items = [];\nitem.price = $x;\n';
  assert.equal(findWord(code, ' item '), 16);
  assert.equal(findWord(code, '$x'), 29);
  assert.equal(findWord(code, 'missing'), -1);
  assert.equal(findWord(code, 'item.price'), -1);
  assert.equal(findWord(code, '?.'), -1);
});

test('hover Markdown becomes plain text', () => {
  assert.equal(plainHover(['```typescript\nconst a: number\n```', '', 'Adds *things*.']), 'const a: number\n\nAdds *things*.');
});
