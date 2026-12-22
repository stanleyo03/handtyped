import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { readThemeFile } from '../src/core/themeFile.ts';

const reader = (files: Record<string, string>) => async (file: string) => {
  const text = files[path.basename(file)];
  if (text === undefined) throw new Error('ENOENT');
  return text;
};
const rule = (scope: string, foreground: string) => ({ scope, settings: { foreground } });

test('comments, trailing commas and included files are read, with the outer file winning', async () => {
  const theme = await readThemeFile('/t/main.json', reader({
    'main.json': `\ufeff{ // "include": "./no.json"
      "include": "./base.json", /* , } */
      "colors": { "editor.background": "#101010", },
      "tokenColors": [ { "scope": "string", "settings": { "foreground": "#aabbcc" } }, ],
      "url": "https://x//y",
    }`,
    'base.json': JSON.stringify({ colors: { 'editor.background': '#000000', 'editor.foreground': '#eeeeee' }, tokenColors: [rule('comment', '#777777')] }),
  }));
  assert.deepEqual([theme!.bg, theme!.fg], ['#101010', '#eeeeee']);
  assert.deepEqual(theme!.settings.map((s) => s.scope), ['comment', 'string']);
});

test('a missing include still gives the colours that could be read', async () => {
  const theme = await readThemeFile('/t/a.json', reader({ 'a.json': JSON.stringify({ include: './gone.json', tokenColors: [rule('x', '#123456')] }) }));
  assert.equal(theme!.settings.length, 1);
});

test('files that include each other do not loop', async () => {
  const file = (include: string) => JSON.stringify({ include, tokenColors: [rule('x', '#123456')] });
  assert.ok(await readThemeFile('/t/a.json', reader({ 'a.json': file('./b.json'), 'b.json': file('./a.json') })));
});

test('themes that cannot be used give null', async () => {
  const read = reader({ 'a.json': '{', 'b.tmTheme': '<plist/>', 'c.json': '{"tokenColors":"./x.tmTheme"}', 'd.json': '[]' });
  for (const name of ['a.json', 'b.tmTheme', 'c.json', 'd.json', 'gone.json']) assert.equal(await readThemeFile(`/t/${name}`, read), null, name);
});
