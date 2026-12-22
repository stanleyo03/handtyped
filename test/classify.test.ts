import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentMarkers, languageOf, markAuto } from '../src/core/classify.ts';
import { DEFAULTS } from '../src/core/preferences.ts';

const { fillIn } = DEFAULTS;

/** Returns the added lines the user still has to type. */
const typed = (lang: string, ...text: string[]) =>
  markAuto(text.map((t) => ({ kind: 'added' as const, text: t })), lang, fillIn).filter((l) => !l.auto).map((l) => l.text);

test('blank lines are filled in for every language', () => {
  assert.deepEqual(typed('unknown', '', '   ', 'x'), ['x']);
});

test('an unknown language fills in nothing else', () => {
  assert.deepEqual(typed('unknown', '# a', '// b', 'import c'), ['# a', '// b', 'import c']);
});

test('line comments', () => {
  assert.deepEqual(typed('typescript', '  // note', 'a();'), ['a();']);
  assert.deepEqual(typed('python', '# note', 'a()'), ['a()']);
  assert.deepEqual(typed('cpp', '// note', 'a();'), ['a();']);
});

test('code with a trailing comment is still typed', () => {
  assert.deepEqual(typed('typescript', 'a(); // why', 'b(); /* c */'), ['a(); // why', 'b(); /* c */']);
});

test('block comments', () => {
  assert.deepEqual(typed('java', '/**', ' * doc', ' */', 'a();', '/* one */', 'b();'), ['a();', 'b();']);
  assert.deepEqual(typed('java', '/* lead */ a();', 'b();'), ['/* lead */ a();', 'b();']);
});

test('Python docstrings', () => {
  assert.deepEqual(typed('python', 'def f():', '    """One."""', '    return 1'), ['def f():', '    return 1']);
  assert.deepEqual(typed('python', "'''", 'text', "'''", 'x = 1'), ['x = 1']);
  assert.deepEqual(typed('python', 'q = """', 'select', '"""'), ['q = """', 'select', '"""']);
});

test('JavaScript imports, including multi-line ones', () => {
  assert.deepEqual(typed('typescript', "import a from 'a';", "import 'b';", 'import type { T } from "t"', 'go();'), ['go();']);
  assert.deepEqual(typed('typescript', 'import {', '  a,', '  b,', "} from 'x';", 'go();'), ['go();']);
});

test('dynamic import and import.meta are typed', () => {
  const code = ["import('x').then(go);", 'import.meta.url;'];
  assert.deepEqual(typed('typescript', ...code), code);
});

test('Python imports, including parenthesised ones', () => {
  assert.deepEqual(typed('python', 'import os', 'from x import (', '    a,', ')', 'go()'), ['go()']);
  assert.deepEqual(typed('python', 'from x import a', 'importer = 1'), ['importer = 1']);
});

test('includes and imports in other languages', () => {
  assert.deepEqual(typed('cpp', '#include <vector>', '#define A 1'), ['#define A 1']);
  assert.deepEqual(typed('java', 'package a.b;', 'import java.util.List;', 'class A {}'), ['class A {}']);
  assert.deepEqual(typed('go', 'import (', '  "fmt"', ')', 'func f() {}'), ['func f() {}']);
  assert.deepEqual(typed('rust', 'use std::{', '  fs,', '};', 'fn f() {}'), ['fn f() {}']);
});

test('context lines carry comment state into added lines, and are never marked', () => {
  const out = markAuto(
    [{ kind: 'context', text: '/*' }, { kind: 'added', text: 'inside' }, { kind: 'context', text: '*/' }, { kind: 'added', text: 'code' }],
    'java',
    fillIn,
  );
  assert.deepEqual(out.map((l) => !!l.auto), [false, true, false, false]);
});

test('removed lines do not affect what follows', () => {
  const out = markAuto([{ kind: 'removed', text: '/*' }, { kind: 'added', text: 'code' }], 'java', fillIn);
  assert.equal(!!out[1]?.auto, false);
});

test('state does not leak across a gap between hunks', () => {
  const out = markAuto(
    [{ kind: 'context', text: '/*', newNo: 5 }, { kind: 'added', text: 'code', newNo: 40 }],
    'java',
    fillIn,
  );
  assert.equal(!!out[1]?.auto, false);
});

test('languageOf uses the file extension', () => {
  assert.equal(languageOf('C:\\x\\A.TSX'), 'typescript');
  assert.equal(languageOf('/x/a.py'), 'python');
  assert.equal(languageOf('/x/a.hpp'), 'cpp');
  assert.equal(languageOf('/x/Makefile'), 'plaintext');
});

test('brackets in comments and strings do not extend an import', () => {
  assert.deepEqual(typed('typescript', 'import {', '  a, // see (docs', "} from './(group/x';", 'go();'), ['go();']);
  assert.deepEqual(typed('python', 'from x import (  # why (', '    a,', ')', 'go()'), ['go()']);
});

test('triple-quoted arguments are code, not docstrings', () => {
  const code = ['c.execute(', '    """', '    select 1', '    """', ')'];
  assert.deepEqual(typed('python', ...code), code);
  assert.deepEqual(typed('python', 'def f():  # note', '    """Doc."""', '    go()'), ['def f():  # note', '    go()']);
});

test('imports and comments can be typed instead of filled in', () => {
  const lines = ["import {", '  a,', "} from 'a';", '', '/* one', ' two */', '// three', 'go();'].map((text) => ({ kind: 'added' as const, text }));
  const auto = (change: Partial<typeof fillIn>) => markAuto(lines, 'typescript', { ...fillIn, ...change }).map((l) => (l.auto ? '-' : 'T')).join('');
  assert.equal(auto({}), '-------T');
  assert.equal(auto({ imports: false }), 'TTT----T');
  assert.equal(auto({ comments: false }), '----TTTT');
});

test('comments are shown with the markers of the file they belong to', () => {
  const cases = { 'a.ts': '//', 'b/c.PY': '#', 'a.sql': '--', 'a.bat': 'REM', 'a.css': '/* */', 'a.scss': '//', 'a.html': '<!-- -->', 'a.vue': '<!-- -->', 'run.sh': '#', Makefile: '#', 'a.xyz': '//' };
  for (const [path, expected] of Object.entries(cases)) assert.equal(commentMarkers(path).join('').replace(/ +/g, ' ').trim(), expected, path);
});
