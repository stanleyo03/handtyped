import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentMarkers, languageOf, markAuto } from '../src/core/classify.ts';
import { KINDS } from '../src/core/kinds.ts';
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

test('the setup of an HTML page is filled in, and its content is typed', () => {
  assert.deepEqual(
    typed(
      'html',
      '<!DOCTYPE html>', '<html lang="en">', '<head>', '  <meta charset="utf-8">', '  <meta', '    name="description"', '    content="x"', '  />', '  <title>Shop</title>',
      '  <link rel="stylesheet" href="a.css">', '  <script src="a.js" defer></script>', '  <style>', '</head>', '<body>', '  <!-- note', '  more -->', '  <main id="app">Hi</main>',
      '  <script>', '</body>', '</html>',
    ),
    ['  <style>', '  <main id="app">Hi</main>', '  <script>'],
  );
  assert.deepEqual(typed('html', '<html><head><title>A</title></head><body>', '<p>x</p>'), ['<p>x</p>']);
});

test('HTML that only resembles page setup is typed', () => {
  const code = ['<header>', '<body onload="go()">', '<title>A</title><p>x</p>', '<script src="a.js">go()</script>', '<!-- a --><p>x</p>', '<metadata>'];
  assert.deepEqual(typed('html', ...code), code);
});

test('boilerplate in other languages', () => {
  const cases: [language: string, filled: string[], typed: string[]][] = [
    ['typescript', ["'use strict';", '"use client"'], ["use('strict');"]],
    ['python', ['if __name__ == "__main__":', "if __name__ == '__main__':"], ['if name == "__main__":']],
    ['cpp', ['#pragma once', '#ifndef CART_H', '#define CART_H', '#endif  // CART_H', 'using namespace std;', 'int main(int argc, char** argv) {', 'int main()'], ['#define MAX 3', '#ifdef DEBUG', 'int mainly() {']],
    ['java', ['public static void main(String[] args) {', '@Override'], ['public static void go(String[] args) {']],
    ['csharp', ['using System.Text;', 'global using X;', 'namespace Shop.Cart;', 'static void Main(string[] args)', '/// <summary>'], ['using var file = Open();', 'using (var f = Open()) {']],
    ['kotlin', ['package a.b', 'import a.b.C', 'fun main() {'], ['fun go() {']],
    ['go', ['package main', 'func main() {'], ['func mainly() {']],
    ['rust', ['fn main() {'], ['fn go() {']],
    ['swift', ['import SwiftUI', '@testable import App'], ['important()']],
    ['php', ['<?php', 'declare(strict_types=1);', 'namespace App;', 'use App\\Models\\User;', "require_once 'a.php';", '# note'], ['use Sortable;', '#[Pure]']],
    ['ruby', ["require 'json'", "require_relative 'a'", '# note', '=begin', 'text', '=end'], ['required = 1']],
    ['r', ['library(dplyr)', '# note'], ['x <- 1']],
    ['sql', ['-- note', '/* note */'], ['select 1;']],
    ['shell', ['#!/bin/bash', 'set -euo pipefail', 'source ./a.sh', '. ./a.sh'], ['./a.sh', 'set x']],
    ['powershell', ['<# note', '#>', 'Import-Module A'], ['Get-Item a']],
    ['bat', ['@echo off', 'REM note', 'rem note', ':: note'], ['echo off']],
    ['css', ['@charset "utf-8";', '@import url(https://x.y/a.css);', '@use "a";', '/* note */'], ['.a { color: red; }', '@media print {']],
    ['vue', ['<script setup lang="ts">', "import { ref } from 'vue';", '</script>', '<template>', '</template>', '<style scoped>', '</style>', '<!-- note -->'], ['<template v-if="a">', 'const a = ref(1);']],
  ];
  for (const [language, filled, code] of cases) assert.deepEqual(typed(language, ...filled, ...code), code, language);
});

test('boilerplate can be typed instead of filled in', () => {
  const lines = ['<!DOCTYPE html>', '<meta', 'charset="utf-8">', '<!-- a -->', '<p>'].map((text) => ({ kind: 'added' as const, text }));
  const auto = (change: Partial<typeof fillIn>) => markAuto(lines, 'html', { ...fillIn, ...change }).map((l) => (l.auto ? '-' : 'T')).join('');
  assert.equal(auto({}), '----T');
  assert.equal(auto({ boilerplate: false }), 'TTT-T');
});

test('every language in the file checklist is recognised', () => {
  const plain = ['Markdown', 'JSON', 'YAML', 'Plain text'];
  for (const { label, patterns } of KINDS.filter((k) => !plain.includes(k.label))) {
    for (const pattern of patterns) assert.notEqual(languageOf(pattern), 'plaintext', `${label} ${pattern}`);
  }
});

/** The code the user has to type on each line, with `|` where a filled-in comment starts. */
const shown = (lang: string, text: string[], change: Partial<typeof fillIn> = {}) =>
  markAuto(text.map((t) => ({ kind: 'added' as const, text: t })), lang, { ...fillIn, ...change })
    .map((l) => (l.auto ? '-' : l.commentAt === undefined ? l.text : `${l.text.slice(0, l.commentAt)}|`));

test('a comment after code on the same line is filled in', () => {
  const cases: [language: string, text: string, expected: string][] = [
    ['python', 'test = {} # this initialized a dict', 'test = {} |'],
    ['python', "s = 'it''s # not' + \"a \\\" # b\"  # it's", "s = 'it''s # not' + \"a \\\" # b\"  |"],
    ['python', 'x = """a # b"""  # c', 'x = """a # b"""  |'],
    ['typescript', 'a(); // why', 'a(); |'],
    ['typescript', 'b(); /* c */', 'b(); |'],
    ['typescript', 'f(/* it\'s */ b); // c', 'f(/* it\'s */ b); |'],
    ['typescript', "get('https://x.y'); // c", "get('https://x.y'); |"],
    ['typescript', String.raw`/https?:\/\//.test(u); // c`, String.raw`/https?:\/\//.test(u); |`],
    ['rust', "fn f<'a>(s: &'a str) { // c", "fn f<'a>(s: &'a str) { |"],
    ['sql', 'select 1; -- one', 'select 1; |'],
    ['shell', 'echo "${#a}" # length', 'echo "${#a}" |'],
    ['css', '.a { color: red; } /* c */', '.a { color: red; } |'],
    ['html', '<p>x</p> <!-- c -->', '<p>x</p> |'],
  ];
  for (const [language, text, expected] of cases) assert.deepEqual(shown(language, [text]), [expected], text);
});

test('code that only resembles a comment is typed', () => {
  const cases: [language: string, ...text: string[]][] = [
    ['python', "color = '#fff'"], ['python', 'x = """ # text', 'more # text', '"""'],
    ['typescript', 'const u = `http://x //y'], ['typescript', 'f(/* a */ b);'], ['typescript', "glob('src/**/*.ts');"],
    ['shell', 'echo $# ${a#b}'], ['ruby', 'puts "#{a} # b"'], ['css', 'a { background: url(//x.y/a.png); }'],
    ['css', 'a { background: url(http://x.y/a.png); }'], ['bat', 'echo rem x'], ['sql', "select '-- a';"], ['unknown', 'a # b'],
  ];
  for (const [language, ...text] of cases) assert.deepEqual(shown(language, text), text, text[0]);
});

test('a comment that starts after code can go on over the next lines', () => {
  assert.deepEqual(shown('typescript', ['a(); /* one', 'two */', 'b();']), ['a(); |', '-', 'b();']);
});

test('comments after code follow the settings', () => {
  assert.deepEqual(shown('python', ['x = 1  # c'], { comments: false }), ['x = 1  # c']);
  assert.deepEqual(shown('python', ['import a  # c'], { imports: false }), ['import a  |']);
  assert.deepEqual(shown('python', ['import a  # c']), ['-']);
});
