/**
 * `scripts/check-release-ref.mjs`, run the way the release workflow runs it: a
 * child process in a repository, with the two variables GitHub Actions sets.
 *
 * Each case builds a small repository in a temporary directory. The children
 * get an environment with every `GIT_*` variable removed and no user or system
 * configuration, so a run started from a git hook (which exports the index and
 * directory of the repository being committed to) cannot reach that repository,
 * and discovery is stopped at the temporary directory.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

declare const process: {
  readonly execPath: string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

const script = resolve('scripts', 'check-release-ref.mjs');

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const repositories: string[] = [];

afterEach(() => {
  for (const repository of repositories.splice(0)) {
    rmSync(repository, { recursive: true, force: true });
  }
});

const REF_VARIABLES = ['GITHUB_REF_TYPE', 'GITHUB_REF_NAME'];

/** The parent's environment without git's variables and without the ref the suite itself runs on. */
function isolatedEnv(repository: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    const upper = name.toUpperCase();
    if (value !== undefined && !upper.startsWith('GIT_') && !REF_VARIABLES.includes(upper)) {
      env[name] = value;
    }
  }
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(repository, 'no-global-config'),
    GIT_CEILING_DIRECTORIES: dirname(repository),
    GIT_AUTHOR_NAME: 'Release Ref Test',
    GIT_AUTHOR_EMAIL: 'release-ref@example.invalid',
    GIT_COMMITTER_NAME: 'Release Ref Test',
    GIT_COMMITTER_EMAIL: 'release-ref@example.invalid',
  };
}

function git(repository: string, ...args: readonly string[]): void {
  execFileSync('git', args, {
    cwd: repository,
    env: isolatedEnv(repository),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * A repository whose `package.json` names `version`, with one commit that
 * `origin/main` points at. `ahead` adds a commit `origin/main` does not have;
 * `withoutReleaseBranch` leaves `origin/main` out altogether.
 */
function repositoryAt(
  version: string | undefined,
  options: { readonly ahead?: boolean; readonly withoutReleaseBranch?: boolean } = {}
): string {
  const repository = mkdtempSync(join(tmpdir(), 'release-ref-'));
  repositories.push(repository);
  writeFileSync(join(repository, 'no-global-config'), '', 'utf8');
  writeFileSync(
    join(repository, 'package.json'),
    JSON.stringify(version === undefined ? {} : { version }),
    'utf8'
  );
  git(repository, 'init', '--quiet');
  git(repository, 'commit', '--quiet', '--allow-empty', '--message', 'first');
  if (options.withoutReleaseBranch !== true) {
    git(repository, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  }
  if (options.ahead === true) {
    git(repository, 'commit', '--quiet', '--allow-empty', '--message', 'second');
  }
  return repository;
}

function check(repository: string, ref: { type?: string; name?: string }): Run {
  const env = {
    ...isolatedEnv(repository),
    ...(ref.type === undefined ? {} : { GITHUB_REF_TYPE: ref.type }),
    ...(ref.name === undefined ? {} : { GITHUB_REF_NAME: ref.name }),
  };
  try {
    const stdout = execFileSync(process.execPath, [script], {
      cwd: repository,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? -1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

describe('check-release-ref', { timeout: 60_000 }, () => {
  describe('on a tag', () => {
    it('accepts a tag that names the package version on a commit main has', () => {
      const result = check(repositoryAt('1.2.3'), { type: 'tag', name: 'v1.2.3' });

      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('tag v1.2.3 names the version in package.json');
    });

    it('accepts a tag on a commit main has moved past', () => {
      const repository = repositoryAt('1.2.3');
      git(repository, 'commit', '--quiet', '--allow-empty', '--message', 'later');
      git(repository, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
      git(repository, 'checkout', '--quiet', '--detach', 'HEAD~1');

      expect(check(repository, { type: 'tag', name: 'v1.2.3' }).code).toBe(0);
    });

    it('refuses a tag that names another version', () => {
      const result = check(repositoryAt('1.2.3'), { type: 'tag', name: 'v1.2.4' });

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('tag v1.2.4 does not name the version in package.json');
      expect(result.stderr).toContain('expected v1.2.3');
    });

    it('refuses a tag without the v prefix', () => {
      expect(check(repositoryAt('1.2.3'), { type: 'tag', name: '1.2.3' }).code).toBe(1);
    });

    it('refuses a tag on a commit main does not have', () => {
      const result = check(repositoryAt('1.2.3', { ahead: true }), { type: 'tag', name: 'v1.2.3' });

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('which is not on origin/main');
      expect(result.stderr).not.toContain('does not name the version');
    });

    it('reports both rules when both are broken', () => {
      const result = check(repositoryAt('1.2.3', { ahead: true }), { type: 'tag', name: 'v9.9.9' });

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('expected v1.2.3');
      expect(result.stderr).toContain('which is not on origin/main');
    });
  });

  describe('on a manual run', () => {
    it('reports the tag a release needs and enforces nothing', () => {
      const result = check(repositoryAt('1.2.3', { ahead: true }), {
        type: 'branch',
        name: 'some-branch',
      });

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('dry run from branch some-branch');
      expect(result.stdout).toContain('needs the tag v1.2.3');
      expect(result.stdout).toContain('is not on origin/main');
    });

    it('says so when the commit is on main', () => {
      const result = check(repositoryAt('1.2.3'), { type: 'branch', name: 'main' });

      expect(result.code).toBe(0);
      expect(result.stdout).toMatch(/[0-9a-f]{40} is on origin\/main/);
    });
  });

  describe('when a rule cannot be evaluated', () => {
    it.each([
      ['a tag', 'tag', 'v1.2.3'],
      ['a manual run', 'branch', 'main'],
    ])('fails %s in a checkout without origin/main', (_label, type, name) => {
      const result = check(repositoryAt('1.2.3', { withoutReleaseBranch: true }), { type, name });

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('could not be decided');
    });

    it('fails when the ref variables are missing', () => {
      const result = check(repositoryAt('1.2.3'), {});

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('GITHUB_REF_TYPE and GITHUB_REF_NAME must be set');
    });

    it('fails when package.json has no version', () => {
      const result = check(repositoryAt(undefined), { type: 'tag', name: 'v1.2.3' });

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('package.json has no version');
    });
  });
});
