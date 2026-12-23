import { build } from 'esbuild';

const production = process.argv.includes('--production');

// VS Code loads one CommonJS file, and the kit is an ES module, so both go into
// that file. `vscode` stays out of it: VS Code supplies that one itself.
await build({
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  format: 'cjs',
  platform: 'node',
  // The Node that VS Code runs extensions on.
  target: 'node24',
  external: ['vscode'],
  minify: production,
  sourcemap: !production,
});
