// What the published tarball may contain, as a rule each file meets or does not.
//
// `files` in package.json ships `bin`, `dist`, `src` and the documents, and npm
// adds the manifest. A size budget notices that something extra is riding along
// only once it is large; this names the file. Everything published is one of:
//
//   - `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `docs/guide.md`
//   - a module of the command-line tool, directly under `bin/`
//   - a source file under `src/`, or a `README.md` describing a layer of it
//   - under `dist/`, one of the four outputs the compiler writes for a source
//     file that is itself published
//
// and all of the first line are there, and every published source file has all
// four of its outputs. So a stale output left behind after a file moved, a build
// cache, a test, a note or a credential written into one of the three directories
// is reported by path, and so is a source file that was left out of the build.
//
// `inspectPackedFiles` is the rule; `scripts/verify-package.mjs` applies it to
// what `npm pack` produced. Run directly, it reads a JSON array of paths:
//
//   node scripts/package-contents.mjs paths.json
//
// Exit codes: 0 when every path is expected and nothing is missing, 1 otherwise.

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** The manifest and the documents. npm does not mind an entry of `files` that matches nothing. */
const SINGLE_FILES = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'docs/guide.md'];

/** What the compiler writes beside each source file, longest suffix first. */
const OUTPUT_SUFFIXES = ['.d.ts.map', '.js.map', '.d.ts', '.js'];

/** The source path an output under `dist/` was compiled from, or undefined. */
function sourceOf(path) {
  const suffix = OUTPUT_SUFFIXES.find((candidate) => path.endsWith(candidate));
  return suffix === undefined ? undefined : `src/${path.slice('dist/'.length, -suffix.length)}.ts`;
}

/** Whether a path under `src/` is a source file the compiler emits outputs for. */
function isCompiledSource(path) {
  return path.startsWith('src/') && path.endsWith('.ts') && !path.endsWith('.d.ts');
}

/**
 * Sorts the paths of a packed tarball into what does not belong and what is
 * missing.
 *
 * @param {readonly string[]} paths Paths as `npm pack --json` lists them:
 *   relative to the package root, with `/` between segments.
 * @returns {{ unexpected: string[], incomplete: string[] }} `unexpected` holds
 *   each path no rule admits, with the reason; `incomplete` each document that
 *   is not there, and each source file lacking an output, with the output.
 */
export function inspectPackedFiles(paths) {
  const packed = new Set(paths);
  const unexpected = [];
  const incomplete = [];

  for (const path of paths) {
    if (SINGLE_FILES.includes(path)) {
      continue;
    }
    if (path.startsWith('bin/')) {
      const name = path.slice('bin/'.length);
      if (name.includes('/') || !(name.endsWith('.mjs') || name.endsWith('.cjs'))) {
        unexpected.push(`${path} (bin/ holds the command-line tool's modules and nothing else)`);
      }
      continue;
    }
    if (path.startsWith('src/')) {
      if (!(path.endsWith('.ts') || path.endsWith('/README.md'))) {
        unexpected.push(`${path} (src/ holds TypeScript sources and their READMEs)`);
      }
      continue;
    }
    if (path.startsWith('dist/')) {
      const source = sourceOf(path);
      if (source === undefined) {
        unexpected.push(`${path} (not an output the compiler writes)`);
      } else if (!packed.has(source)) {
        unexpected.push(`${path} (no ${source} to have been compiled from)`);
      }
      continue;
    }
    unexpected.push(`${path} (outside bin/, dist/ and src/)`);
  }

  for (const path of SINGLE_FILES) {
    if (!packed.has(path)) {
      incomplete.push(`${path} (not in the package)`);
    }
  }
  for (const path of paths.filter(isCompiledSource)) {
    const stem = `dist/${path.slice('src/'.length, -'.ts'.length)}`;
    for (const suffix of OUTPUT_SUFFIXES) {
      if (!packed.has(`${stem}${suffix}`)) {
        incomplete.push(`${path} (no ${stem}${suffix})`);
      }
    }
  }

  return { unexpected, incomplete };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file] = process.argv.slice(2);
  if (file === undefined) {
    process.stderr.write('usage: node scripts/package-contents.mjs <paths.json>\n');
    process.exit(2);
  }
  const { unexpected, incomplete } = inspectPackedFiles(JSON.parse(readFileSync(file, 'utf8')));
  for (const entry of unexpected) {
    process.stdout.write(`unexpected: ${entry}\n`);
  }
  for (const entry of incomplete) {
    process.stdout.write(`incomplete: ${entry}\n`);
  }
  process.exit(unexpected.length === 0 && incomplete.length === 0 ? 0 : 1);
}
