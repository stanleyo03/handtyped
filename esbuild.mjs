import { copyFile, readFile, rm } from 'node:fs/promises';
import * as esbuild from 'esbuild';

// Shiki's C++ grammar includes this one for shaders inside strings, but it has no licence. An empty one takes its place.
const withoutGlsl = {
  name: 'without-glsl',
  setup: (build) => build.onLoad({ filter: /langs[\\/]dist[\\/]glsl\.mjs$/ }, () => ({ contents: `export default [{ name: 'glsl', scopeName: 'source.glsl', patterns: [], repository: {} }]` })),
};

const common = { bundle: true, logLevel: 'warning', metafile: true };
await rm('dist', { recursive: true, force: true });
const results = await Promise.all([
  esbuild.build({
    ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs',
    platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'],
  }),
  esbuild.build({
    ...common, entryPoints: ['src/highlightWorker.ts'], outfile: 'dist/highlighter.cjs',
    platform: 'node', format: 'cjs', target: 'node20', minify: true, plugins: [withoutGlsl],
  }),
  esbuild.build({
    ...common, entryPoints: ['src/hook/handtyped-hook.ts'], outfile: 'dist/handtyped-hook.mjs',
    platform: 'node', format: 'esm', target: 'node18',
  }),
  esbuild.build({
    ...common, entryPoints: { webview: 'src/webview/main.ts', progress: 'src/webview/progress.ts', overview: 'src/webview/overview.ts' }, outdir: 'dist', format: 'iife', target: 'chrome128',
  }),
]);
await copyFile('src/webview/style.css', 'dist/webview.css');

/** What the notices call a bundled file: a grammar or theme by its own name, anything else by its package. */
function noticeFor(file) {
  const part = /@shikijs\/(?:langs|themes)\/dist\/([^/]+)\.mjs$/.exec(file);
  return part?.[1] ?? /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1];
}
const notices = await readFile('THIRD_PARTY_NOTICES.txt', 'utf8');
const covered = new Set([...notices.matchAll(/^(?:Packages|Grammars|Themes): (.*)$/gm)].flatMap(([, names]) => names.split(', ')));
const bundled = results
  .flatMap(({ metafile }) => Object.values(metafile.outputs))
  .flatMap(({ inputs }) => Object.entries(inputs))
  .filter(([file, { bytesInOutput }]) => bytesInOutput > 0 && !file.endsWith('/glsl.mjs'))
  .map(([file]) => noticeFor(file));
const missing = [...new Set(bundled)].filter((name) => name && !covered.has(name));
if (missing.length > 0) throw new Error(`Add the licences of these to THIRD_PARTY_NOTICES.txt: ${missing.join(', ')}`);
