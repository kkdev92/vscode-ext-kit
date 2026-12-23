/**
 * Table-driven unit contract for the kit's glob translator. It separately
 * protects tail-anchored ignore semantics and whole-path watcher semantics
 * across POSIX/Windows separators, for the syntax VS Code documents for
 * `GlobPattern`. Failures here can invalidate both managed filtering and fake
 * watcher routing.
 */
import { describe, expect, it } from 'vitest';

import {
  compileFullPathGlobMatcher,
  compileGlobMatcher,
} from '../../../src/capabilities/workspace/glob.js';

describe('compileGlobMatcher (tail-anchored: ignore semantics)', () => {
  const CASES: readonly {
    readonly pattern: string;
    readonly path: string;
    readonly hit: boolean;
  }[] = [
    { pattern: '*.log', path: '/logs/app.log', hit: true },
    { pattern: '*.log', path: 'app.log', hit: true },
    // These two are what an unanchored pattern swallows: it matches the
    // segment anywhere in the path rather than as a whole name.
    { pattern: '*.log', path: '/logs/app.log.txt', hit: false },
    { pattern: '*.log', path: '/logs/app.logs', hit: false },
    { pattern: '**/node_modules/**', path: '/repo/node_modules/x/index.js', hit: true },
    { pattern: '**/node_modules/**', path: 'node_modules/x/index.js', hit: true },
    { pattern: '**/node_modules/**', path: '/repo/src/index.js', hit: false },
    { pattern: 'src/*.ts', path: '/repo/src/a.ts', hit: true },
    { pattern: 'src/*.ts', path: '/repo/src/deep/a.ts', hit: false },
    // No star at all is a substring test, which is what `['dist']` means.
    { pattern: 'dist', path: '/repo/dist/main.js', hit: true },
    { pattern: 'dist', path: '/repo/src/main.js', hit: false },
    // A dot is a literal, not "any character".
    { pattern: '*.ts', path: '/repo/axts', hit: false },
    { pattern: '**/*.ts', path: 'a.ts', hit: true },
    { pattern: '**/*.ts', path: '/deep/nested/a.ts', hit: true },
    // Each choice of a group is written out, then read on its own.
    { pattern: '*.{log,tmp}', path: '/logs/app.tmp', hit: true },
    { pattern: '*.{log,tmp}', path: '/logs/app.txt', hit: false },
    { pattern: '**/{node_modules,dist}/**', path: '/repo/dist/main.js', hit: true },
    { pattern: '**/{node_modules,dist}/**', path: '/repo/src/main.js', hit: false },
    { pattern: '{dist,out}', path: '/repo/out/main.js', hit: true },
    { pattern: '{dist,out}', path: '/repo/src/main.js', hit: false },
    { pattern: '{*.log,dist}', path: '/repo/dist/main.js', hit: true },
    { pattern: '*.{log,{tmp,bak}}', path: '/logs/app.bak', hit: true },
    { pattern: 'app?.log', path: '/logs/app1.log', hit: true },
    { pattern: 'app?.log', path: '/logs/app10.log', hit: false },
    { pattern: '*.[jt]s', path: '/src/a.ts', hit: true },
    { pattern: '*.[jt]s', path: '/src/a.cs', hit: false },
    { pattern: '**/[!_]*.ts', path: '/src/a.ts', hit: true },
    { pattern: '**/[!_]*.ts', path: '/src/_a.ts', hit: false },
    // The folder is part of what a trailing globstar covers: VS Code reports one
    // that is moved to the trash as a single event for the folder.
    { pattern: '**/node_modules/**', path: '/repo/node_modules', hit: true },
    // A name that holds a bracket or a brace is still given as it is.
    { pattern: '[slug].tsx', path: '/app/[slug].tsx', hit: true },
    { pattern: '/app/{id}/page.tsx', path: '/app/{id}/page.tsx', hit: true },
    // Nothing is written, so nothing is ignored.
    { pattern: '', path: '/repo/src/main.js', hit: false },
  ];

  for (const { pattern, path, hit } of CASES) {
    it(`${hit ? 'matches' : 'rejects'} "${path}" for "${pattern}"`, () => {
      expect(compileGlobMatcher(pattern)(path)).toBe(hit);
    });
  }

  it('accepts a Windows separator too', () => {
    expect(compileGlobMatcher('**/node_modules/**')('C:\\repo\\node_modules\\x\\i.js')).toBe(true);
    expect(compileGlobMatcher('*.log')('C:\\logs\\app.log')).toBe(true);
    expect(compileGlobMatcher('src/generated')('C:\\repo\\src\\generated\\a.ts')).toBe(true);
    // An fsPath can be given as it is, which is how a caller names one file.
    expect(compileGlobMatcher('C:\\repo\\out.js')('C:\\repo\\out.js')).toBe(true);
  });

  it('refuses a pattern whose groups multiply without a useful limit', () => {
    expect(() => compileGlobMatcher('*{a,b}'.repeat(30))).toThrow(/more than 1000 patterns/u);
  });

  it('reads an entry with a group that never closes in one pass', () => {
    // An entry can come from a setting. Looking for a group again at every comma
    // would take this one longer than a test may run.
    const entry = `{{${','.repeat(100_000)}`;

    expect(compileGlobMatcher(entry)(`/repo/${entry}`)).toBe(true);
  });
});

describe('compileFullPathGlobMatcher (whole path: watch semantics)', () => {
  const CASES: readonly {
    readonly pattern: string;
    readonly path: string;
    readonly hit: boolean;
  }[] = [
    // A leading globstar segment matches zero segments as well as many.
    { pattern: '**/*.ts', path: 'a.ts', hit: true },
    { pattern: '**/*.ts', path: 'src/a.ts', hit: true },
    { pattern: '**/*.ts', path: 'src/deep/a.ts', hit: true },
    { pattern: '**/*.ts', path: 'src/a.md', hit: false },
    // A single star does not cross a separator, so this is "here only".
    { pattern: '*.ts', path: 'a.ts', hit: true },
    { pattern: '*.ts', path: 'src/a.ts', hit: false },
    { pattern: 'src/**/*.ts', path: 'src/deep/a.ts', hit: true },
    { pattern: 'src/**/*.ts', path: 'src/a.ts', hit: true },
    { pattern: 'src/**/*.ts', path: 'lib/a.ts', hit: false },
    // Whole-path anchoring: no tail match.
    { pattern: 'src/*.ts', path: 'repo/src/a.ts', hit: false },
    { pattern: '**/*.project.json', path: 'a.project.json', hit: true },
    { pattern: '**/*.project.json', path: 'a.project.jsonx', hit: false },
    { pattern: '**/*.{ts,tsx}', path: 'src/a.tsx', hit: true },
    { pattern: '**/*.{ts,tsx}', path: 'src/a.md', hit: false },
    { pattern: '**/*.{ts}', path: 'src/a.ts', hit: true },
    { pattern: '{src/**,*.json}', path: 'src/deep/a.ts', hit: true },
    { pattern: '{src/**,*.json}', path: 'package.json', hit: true },
    { pattern: '{src/**,*.json}', path: 'lib/a.json', hit: false },
    { pattern: 'example.[0-9]', path: 'example.7', hit: true },
    { pattern: 'example.[0-9]', path: 'example.a', hit: false },
    { pattern: 'example.[!0-9]', path: 'example.a', hit: true },
    { pattern: 'example.[!0-9]', path: 'example.7', hit: false },
    { pattern: 'a?c', path: 'abc', hit: true },
    { pattern: 'a?c', path: 'a/c', hit: false },
    { pattern: 'src/**', path: 'src', hit: true },
    // Two stars reach across folders only when they are the whole segment.
    { pattern: '**.ts', path: 'a.ts', hit: true },
    { pattern: '**.ts', path: 'src/a.ts', hit: false },
  ];

  for (const { pattern, path, hit } of CASES) {
    it(`${hit ? 'matches' : 'rejects'} "${path}" for "${pattern}"`, () => {
      expect(compileFullPathGlobMatcher(pattern)(path)).toBe(hit);
    });
  }
});
