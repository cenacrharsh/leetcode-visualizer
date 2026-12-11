// Builds the extension host bundle, the webview bundle and the CLI test script into dist/.
//   node esbuild.mjs            build once
//   node esbuild.mjs --watch    rebuild on change
import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync } from 'fs';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production'); // for the .vsix: minified, no source maps

mkdirSync('dist', { recursive: true });
copyFileSync('node_modules/web-tree-sitter/web-tree-sitter.wasm', 'dist/web-tree-sitter.wasm');
copyFileSync('node_modules/tree-sitter-cpp/tree-sitter-cpp.wasm', 'dist/tree-sitter-cpp.wasm');

const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node18', sourcemap: !production, minify: production, external: ['vscode'], logLevel: 'info',
  // the ESM build of web-tree-sitter needs import.meta.url, which a CJS bundle doesn't have
  alias: { 'web-tree-sitter': './node_modules/web-tree-sitter/web-tree-sitter.cjs' } };
const configs = [
  { ...node, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js' },
  { ...node, entryPoints: ['scripts/try.ts'], outfile: 'dist/try.js' },
  { ...node, entryPoints: ['scripts/guard-check.ts'], outfile: 'dist/guard-check.js' },
  { ...node, entryPoints: ['scripts/narrate-check.ts'], outfile: 'dist/narrate-check.js' },
  { ...node, entryPoints: ['scripts/bug-eval.ts'], outfile: 'dist/bug-eval.js' },
  {
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    sourcemap: !production,
    minify: production,
    entryPoints: ['webview/index.tsx'],
    outfile: 'dist/webview.js',
    jsx: 'automatic',
    logLevel: 'info',
  },
];

if (watch) {
  for (const c of configs) await (await esbuild.context(c)).watch();
} else {
  await Promise.all(configs.map((c) => esbuild.build(c)));
}
