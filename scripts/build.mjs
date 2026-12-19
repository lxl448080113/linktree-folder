import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
await build({
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  outfile: 'main.js',
  bundle: true,
  target: 'es2020',
  platform: 'browser',
  format: 'cjs',
  external: ['obsidian'],
  banner: { js: '/*! linktree folder\n' + license.trim() + '\n*/' },
});
