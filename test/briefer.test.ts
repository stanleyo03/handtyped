import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Change } from '../src/core/types.ts';
import { Briefer, type BriefingState } from '../src/briefer.ts';
import { Overviews } from '../src/overviews.ts';
import { Project } from '../src/project.ts';

const REPLY = '[{"why": "Adds codes.", "purpose": "Works out totals.", "words": []}]';
const until = async (done: () => boolean) => {
  for (const end = Date.now() + 5000; !done(); ) {
    assert.ok(Date.now() < end, 'timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

function setup(t: TestContext, ask: (prompt: string, signal: AbortSignal) => Promise<string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handtyped-'));
  // git may still be running in the folder, which keeps Windows from deleting it.
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 }));
  const names = ['price.ts', 'main.ts'];
  fs.writeFileSync(path.join(root, 'price.ts'), '');
  fs.writeFileSync(path.join(root, 'main.ts'), "import './price';\nstartShop();\n");
  const project = new Project(root, async () => names);
  const updates: BriefingState[] = [];
  const briefer = new Briefer({ ask, projectAt: () => project, overviews: new Overviews(undefined, async () => ''), onUpdate: (s) => updates.push(structuredClone(s)) });
  t.after(() => briefer.forget());
  const change = (id: string, file = 'price.ts'): Change => ({
    id, path: file, languageId: 'typescript', occurrences: 1, lines: [{ kind: 'added', text: 'go();', newNo: 1 }], source: { before: '', after: 'go();' }, folder: root,
  });
  return { briefer, updates, change };
}

test('a briefing says what uses the file first, and is ready once Claude answers', async (t) => {
  let prompt = '';
  const s = setup(t, async (p) => ((prompt = p), REPLY));
  const first = s.briefer.show(s.change('1'))!;
  assert.deepEqual([first.status, first.usedBy, first.open], ['loading', null, true]);
  await until(() => s.updates.at(-1)?.status === 'ready');
  assert.deepEqual(s.updates[0]!.usedBy, ['main.ts']);
  assert.equal(s.updates.at(-1)!.briefing!.purpose, 'Works out totals.');
  assert.ok(prompt.includes('startShop();'));
  assert.match(s.briefer.about('1'), /Works out totals\.[\s\S]*main\.ts/);
  assert.equal(s.briefer.about('2'), '');
  assert.equal(s.briefer.show(s.change('1'))!.status, 'ready'); // Asked for again, as when the tab is reopened.
});

test('a file met before opens closed', async (t) => {
  const s = setup(t, async () => REPLY);
  assert.equal(s.briefer.show(s.change('1'))!.open, true);
  assert.equal(s.briefer.show(s.change('2', 'main.ts'))!.open, true);
  assert.equal(s.briefer.show(s.change('3'))!.open, false);
});

test('an answer for a change that has gone is dropped and its request cancelled', async (t) => {
  let first: AbortSignal | undefined;
  const s = setup(t, (_, signal) => {
    if (first) return Promise.resolve(REPLY);
    first = signal;
    return new Promise((_done, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))));
  });
  s.briefer.show(s.change('1'));
  await until(() => first !== undefined);
  s.briefer.show(s.change('2'));
  await until(() => s.updates.at(-1)?.status === 'ready');
  assert.ok(first!.aborted);
  assert.ok(s.updates.every((u) => u.id === '2' || u.status === 'loading'));
});

test('a failure keeps what uses the file, and is only tried again when asked', async (t) => {
  let asked = 0;
  const s = setup(t, async () => {
    if (++asked === 1) throw new Error('offline');
    return REPLY;
  });
  s.briefer.show(s.change('1'));
  await until(() => s.updates.at(-1)?.status === 'failed');
  assert.deepEqual(s.updates.at(-1)!.usedBy, ['main.ts']);
  assert.equal(s.briefer.show(s.change('1'))!.status, 'failed');
  assert.equal(asked, 1);
  s.briefer.retry('1');
  await until(() => s.updates.at(-1)?.status === 'ready');
});

test('files that may hold secrets get no briefing', (t) => {
  const s = setup(t, async () => assert.fail('asked'));
  assert.equal(s.briefer.show(s.change('1', 'secrets.ts')), undefined);
});

test('a file git ignores gets no briefing, and nothing is sent', async (t) => {
  const s = setup(t, async () => assert.fail('asked'));
  execFileSync('git', ['init', '-q'], { cwd: s.change('1').folder! });
  fs.writeFileSync(path.join(s.change('1').folder!, '.gitignore'), 'price.ts\n');
  s.briefer.show(s.change('1'));
  await until(() => s.updates.at(-1)?.status === 'private');
  s.briefer.retry('1');
  assert.equal(s.updates.at(-1)!.status, 'private');
});
