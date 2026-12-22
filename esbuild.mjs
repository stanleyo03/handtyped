import { copyFile, rm } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const common = { bundle: true, logLevel: 'warning' };
await rm('dist', { recursive: true, force: true });
await Promise.all([
  esbuild.build({
    ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs',
    platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'],
  }),
  esbuild.build({
    ...common, entryPoints: ['src/highlightWorker.ts'], outfile: 'dist/highlighter.cjs',
    platform: 'node', format: 'cjs', target: 'node20', minify: true,
  }),
  esbuild.build({
    ...common, entryPoints: ['src/hook/handtyped-hook.ts'], outfile: 'dist/handtyped-hook.mjs',
    platform: 'node', format: 'esm', target: 'node18',
  }),
  esbuild.build({
    ...common, entryPoints: { webview: 'src/webview/main.ts', progress: 'src/webview/progress.ts' }, outdir: 'dist', format: 'iife', target: 'chrome128',
  }),
]);
await copyFile('src/webview/style.css', 'dist/webview.css');
