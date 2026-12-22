import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KINDS } from '../src/core/kinds.ts';
import { OWN_SYNTAX } from '../src/core/syntaxThemes.ts';
import { THEMES } from '../src/core/themes.ts';
import { highlight } from '../src/highlighter.ts';

const red = { bg: '#000000', fg: '#ffffff', settings: [{ scope: 'string', settings: { foreground: '#ff0000' } }] };
const colorsOf = (line: [number, string][]) => [...new Set(line.map(([, c]) => c))];

test('code is coloured in the context of the whole file', async () => {
  const doc = 'def f():\n    """\n    return 1\n    """\n    return 1\n';
  const { after } = (await highlight({ before: '', after: doc }, 'a.py', { ...red, settings: [{ scope: ['string', 'comment'], settings: { foreground: '#ff0000' } }] }))!;
  assert.deepEqual(colorsOf(after[2]!), ['#ff0000']);
  assert.ok(!colorsOf(after[4]!).includes('#ff0000'));
});

test('colours cover every line exactly, in both versions of the file', async () => {
  const before = 'const a = `x ${b} y`;\n\n\tgo("é😀"); // z  \n';
  const { before: old, after } = (await highlight({ before, after: `${before}end` }, 'a.ts', red))!;
  const lengths = (lines: [number, string][][]) => lines.map((l) => l.reduce((n, [part]) => n + part, 0));
  assert.deepEqual(lengths(old), before.split('\n').map((l) => l.length));
  assert.deepEqual(lengths(after), `${before}end`.split('\n').map((l) => l.length));
  assert.ok([...old, ...after].flat().every(([, c]) => /^#[0-9a-f]{6}$/.test(c)));
});

test('every file kind and every theme can be used', async () => {
  for (const pattern of KINDS.flatMap((k) => k.patterns)) {
    if (pattern !== '*.txt') assert.ok(await highlight({ before: '', after: 'a = "b"' }, pattern.replace('*', 'a'), red), pattern);
  }
  const source = { before: '', after: 'const total = count("x", 1); // c' };
  for (const { id, syntax, colors } of THEMES) {
    const own = OWN_SYNTAX[syntax];
    const { after } = (await highlight(source, 'a.ts', own ? { ...own, bg: colors.bg, fg: colors.ink } : syntax))!;
    assert.ok(colorsOf(after[0]!).length > 2, id);
  }
});

test('unknown languages and very large files are left plain', async () => {
  assert.equal(await highlight({ before: '', after: 'x' }, 'a.txt', red), null);
  assert.equal(await highlight({ before: '', after: 'x\n'.repeat(5001) }, 'a.ts', red), null);
  assert.equal(await highlight({ before: '', after: 'x'.repeat(600_000) }, 'a.ts', red), null);
});
