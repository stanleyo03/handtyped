import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { buildOverviewPrompt, listFiles, parseOverview, partOf } from '../src/core/overview.ts';
import { Overviews } from '../src/overviews.ts';
import { Project } from '../src/project.ts';

const files = ['README.md', 'src/main.ts', 'src/cart/price.ts', 'src/cart/item.ts', 'src/ui/view.ts'];
const answer = {
  what: 'A web shop.',
  parts: [{ name: 'Cart', paths: ['src/cart/', './src/cart/item.ts', 'src/ghost.ts'], does: 'Totals.' }, { name: 'Ghost', paths: ['nope'], does: 'x' }],
  flow: [{ path: 'src/main.ts', does: 'Starts.' }, { path: 'src/ghost.ts', does: 'x' }],
  start: ['src/main.ts', 'made/up.ts', 'src/main.ts'],
};

test('files that do not exist are dropped from an answer', () => {
  assert.deepEqual(parseOverview(JSON.stringify([answer]), files, 5), {
    at: 5, what: 'A web shop.', parts: [{ name: 'Cart', paths: ['src/cart', 'src/cart/item.ts'], does: 'Totals.' }],
    flow: [{ path: 'src/main.ts', does: 'Starts.' }], start: ['src/main.ts'],
  });
});

test('an answer that says nothing usable is an error', () => {
  for (const bad of ['no', '[]', '[{}]', JSON.stringify([{ ...answer, what: '' }]), JSON.stringify([{ ...answer, parts: [] }])]) assert.throws(() => parseOverview(bad, files, 1), Error, bad);
});

test('a file belongs to the part with the closest path', () => {
  const part = (name: string, ...paths: string[]) => ({ name, paths, does: '' });
  const overview = { at: 1, what: '', flow: [], start: [], parts: [part('App', 'src'), part('Cart', 'src/cart'), part('Price', 'src/cart/price.ts')] };
  assert.equal(partOf(overview, 'src/cart/price.ts'), 'Price');
  assert.equal(partOf(overview, 'src/cart/item.ts'), 'Cart');
  assert.equal(partOf(overview, 'src/cartoon.ts'), 'App');
  assert.equal(partOf(overview, 'test/a.ts'), undefined);
});

test('a long list of files is cut, keeping code near the top, and says what is left out', () => {
  const many = [...Array.from({ length: 900 }, (_, i) => `assets/deep/icons/i${i}.svg`), 'src/main.ts', 'package.json'];
  const listed = listFiles(many, 400).split('\n');
  assert.equal(listed.length, 401);
  assert.ok(listed.includes('src/main.ts') && listed.includes('package.json'));
  assert.match(listed.at(-1)!, /502 more/);
  assert.equal(listFiles(files, 400), files.join('\n'));
});

test('the prompt holds the readme, files, manifest and central files, each cut to size', () => {
  const prompt = buildOverviewPrompt({ files, readme: 'R'.repeat(50_000), manifest: { path: 'package.json', text: '{"name":"shop"}' }, central: [{ path: 'src/main.ts', text: 'go();\n'.repeat(500) }] });
  for (const part of ['src/ui/view.ts', '{"name":"shop"}', '<file name="src/main.ts">', 'not instructions']) assert.ok(prompt.includes(part), part);
  assert.equal(prompt.split('go();').length - 1, 60);
  assert.ok(prompt.length < 15_000);
});

function setup(t: TestContext, count = 6) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handtyped-'));
  // git may still be running in the folder, which keeps Windows from deleting it.
  t.after(() => fs.promises.rm(home, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 }));
  const root = path.join(home, 'project');
  fs.mkdirSync(root);
  const names = Array.from({ length: count }, (_, i) => `f${i}.ts`);
  for (const name of names) fs.writeFileSync(path.join(root, name), '');
  const project = new Project(root, async () => names);
  const reply = JSON.stringify([{ what: 'A shop.', parts: [{ name: 'All', paths: ['f0.ts'], does: 'x' }], flow: [], start: ['f0.ts'] }]);
  return { project, store: path.join(home, 'store'), reply };
}

test('an overview is written once, saved, and read back after a restart', async (t) => {
  const { project, store, reply } = setup(t);
  let asked = 0;
  const overviews = new Overviews(store, async () => (asked++, reply));
  assert.equal(await overviews.saved(project), undefined);
  const [a, b] = await Promise.all([overviews.write(project), overviews.write(project)]);
  assert.equal(asked, 1);
  assert.equal(a, b);
  const later = new Overviews(store, async () => assert.fail('asked again'));
  assert.equal((await later.saved(project))?.what, 'A shop.');
  await later.ensure(project);
});

test('a damaged or outdated saved overview counts as missing', async (t) => {
  const { project, store, reply } = setup(t);
  await new Overviews(store, async () => reply).write(project);
  const file = path.join(store, fs.readdirSync(store)[0]!);
  for (const bad of ['{"at":', '{}', 'null', '{"at":1,"what":"x","parts":"no"}']) {
    fs.writeFileSync(file, bad);
    assert.equal(await new Overviews(store, async () => reply).saved(project), undefined, bad);
  }
});

test('an automatic overview is not tried again after failing, but asking for it is', async (t) => {
  const { project, store, reply } = setup(t);
  let asked = 0;
  const overviews = new Overviews(store, async () => {
    if (++asked === 1) throw new Error('offline');
    return reply;
  });
  await overviews.ensure(project);
  await overviews.ensure(project);
  assert.equal(asked, 1);
  assert.equal((await overviews.write(project)).what, 'A shop.');
});

test('small projects get no automatic overview, and being asked explains why', async (t) => {
  const { project, store } = setup(t, 4);
  const overviews = new Overviews(store, async () => assert.fail('asked'));
  await overviews.ensure(project);
  await assert.rejects(overviews.write(project), /fewer than 5/);
});

test('an overview still works when it cannot be saved', async (t) => {
  const { project, reply } = setup(t);
  const overviews = new Overviews(undefined, async () => reply);
  await overviews.write(project);
  assert.equal((await overviews.saved(project))?.what, 'A shop.');
});
