import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { bandsOf, pickTheme, readThemeFile } from '../src/core/themeFile.ts';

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

test('the theme named in the settings is used only if it looks like the one on screen', () => {
  const themes = [
    { id: 'Dark+', uiTheme: 'vs-dark', path: 'a' }, { label: 'Paper', uiTheme: 'vs', path: 'b' },
    { id: 'HC', uiTheme: 'hc-black', path: 'c' }, { id: 'Mine', uiTheme: 'hc-black', path: 'd' }, null, { id: 'No path', uiTheme: 'vs' },
  ];
  assert.equal(pickTheme(['Dark+'], themes, 'vs-dark')?.path, 'a');
  assert.equal(pickTheme(['Paper'], themes, 'vs')?.path, 'b');
  assert.equal(pickTheme(['Dark+'], themes, 'vs'), undefined); // A light theme is being previewed.
  assert.equal(pickTheme(['Mine', 'HC'], themes, 'hc-black')?.path, 'd');
  assert.equal(pickTheme(['Dark+', 'HC'], themes, 'hc-black')?.path, 'c'); // High contrast follows the system.
  assert.equal(pickTheme([undefined, 'No path'], themes, 'vs'), undefined);
});

test('the bands behind lines come from the theme, or are the VS Code defaults', async () => {
  const colors = { 'editor.background': '#000000', 'diffEditor.insertedLineBackground': '#ffffff80', 'diffEditor.removedLineBackground': 'red' };
  const theme = await readThemeFile('/t/a.json', reader({ 'a.json': JSON.stringify({ colors, tokenColors: [rule('x', '#123456')] }) }));
  assert.deepEqual(bandsOf(theme!, 'vs-dark'), { bg: '#000000', added: '#808080', removed: '#330000' });
});

test('a theme that leaves out its background gets the one VS Code would use', () => {
  assert.equal(bandsOf({ settings: [] }, 'hc-light').bg, '#ffffff');
  assert.equal(bandsOf({ settings: [] }, 'vs').bg, '#ffffff');
  assert.equal(bandsOf({ settings: [] }, 'hc-black').bg, '#000000');
});
