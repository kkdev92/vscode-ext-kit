/**
 * `scripts/package-contents.mjs`, run as a child process over lists of paths.
 *
 * `npm run verify:package` applies the same rule to the tarball `npm pack`
 * produces, where it can only ever be seen to pass. These are the cases it
 * exists to catch, each a file that would have been published.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

declare const process: { readonly execPath: string };

const script = resolve('scripts', 'package-contents.mjs');

interface Run {
  readonly code: number;
  readonly stdout: string;
}

const scratch: string[] = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function inspect(paths: readonly string[]): Run {
  const dir = mkdtempSync(join(tmpdir(), 'vek-contents-'));
  scratch.push(dir);
  const file = join(dir, 'paths.json');
  writeFileSync(file, JSON.stringify(paths), 'utf8');
  try {
    const stdout = execFileSync(process.execPath, [script, file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string };
    return { code: failed.status ?? -1, stdout: failed.stdout ?? '' };
  }
}

/** A source file and the four outputs the compiler writes for it. */
function compiled(stem: string): string[] {
  return [
    `src/${stem}.ts`,
    `dist/${stem}.js`,
    `dist/${stem}.js.map`,
    `dist/${stem}.d.ts`,
    `dist/${stem}.d.ts.map`,
  ];
}

/** A small tarball with one of everything that belongs in it. */
const WELL_FORMED = [
  'package.json',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  'docs/guide.md',
  'bin/vscode-ext-kit.mjs',
  'bin/vscode-stub.cjs',
  'src/foundation/README.md',
  ...compiled('index'),
  ...compiled('foundation/services/token'),
];

// Each case starts a Node process, which a busy machine can hold up for seconds.
describe('the published file list', { timeout: 30_000 }, () => {
  it('passes a tarball holding only what the package means to publish', () => {
    expect(inspect(WELL_FORMED)).toEqual({ code: 0, stdout: '' });
  });

  it('names an output whose source file is no longer there', () => {
    // What `tsc -b` leaves behind when a file moves: the old outputs stay in
    // dist/ until something cleans it.
    const result = inspect([...WELL_FORMED, 'dist/capabilities/ui/index.js']);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe(
      'unexpected: dist/capabilities/ui/index.js ' +
        '(no src/capabilities/ui/index.ts to have been compiled from)\n'
    );
  });

  it('names whatever else was written into a published directory', () => {
    const strays = [
      'dist/tsconfig.tsbuildinfo',
      'dist/notes.md',
      'src/fixtures/token.json',
      'src/.env',
      'bin/helpers/extra.mjs',
      'bin/notes.txt',
    ];

    const result = inspect([...WELL_FORMED, ...strays]);

    expect(result.code).toBe(1);
    expect(result.stdout.trimEnd().split('\n')).toEqual([
      'unexpected: dist/tsconfig.tsbuildinfo (not an output the compiler writes)',
      'unexpected: dist/notes.md (not an output the compiler writes)',
      'unexpected: src/fixtures/token.json (src/ holds TypeScript sources and their READMEs)',
      'unexpected: src/.env (src/ holds TypeScript sources and their READMEs)',
      "unexpected: bin/helpers/extra.mjs (bin/ holds the command-line tool's modules and nothing else)",
      "unexpected: bin/notes.txt (bin/ holds the command-line tool's modules and nothing else)",
    ]);
  });

  it('names a file outside the three published directories', () => {
    // The guide is published, and nothing else of its folder.
    const strays = ['tests/index.test.ts', '.env', 'docs/samples/extension.ts'];

    const result = inspect([...WELL_FORMED, ...strays]);

    expect(result.code).toBe(1);
    expect(result.stdout.trimEnd().split('\n')).toEqual([
      'unexpected: tests/index.test.ts (outside bin/, dist/ and src/)',
      'unexpected: .env (outside bin/, dist/ and src/)',
      'unexpected: docs/samples/extension.ts (outside bin/, dist/ and src/)',
    ]);
  });

  it('names a source file the build left without one of its outputs', () => {
    const result = inspect(WELL_FORMED.filter((path) => path !== 'dist/index.d.ts'));

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('incomplete: src/index.ts (no dist/index.d.ts)\n');
  });

  it('names a document that did not get in', () => {
    // An entry of `files` that matches nothing is no error to npm, and a guide that
    // was renamed would be missing from the package.
    const result = inspect(WELL_FORMED.filter((path) => path !== 'docs/guide.md'));

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('incomplete: docs/guide.md (not in the package)\n');
  });
});
