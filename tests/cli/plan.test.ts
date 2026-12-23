/**
 * The command-line tool, run as a consumer runs it: a child process, an entry
 * module, and whatever comes out on stdout, stderr and the exit code.
 *
 * The fixtures import the built output, because the tool resolves `vscode` to
 * a stand-in and that only matters for code that actually imports `vscode` —
 * the real adapters in `dist/`. `npm run typecheck` builds it; without it this
 * suite skips rather than failing on a missing file, and says so.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

// Tests execute on Node, but the repo's tsconfig deliberately omits Node types
// (the runtime core must not reach them). Declare the one global this file needs.
declare const process: { readonly execPath: string };

const cli = resolve('bin', 'vscode-ext-kit.mjs');
const fixture = (name: string): string => resolve('tests', 'cli', 'fixtures', name);
const kit = resolve('dist', 'index.js');
const built = existsSync(kit);

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the CLI and captures everything, whichever way it exits. */
function run(...args: readonly string[]): Run {
  try {
    const stdout = execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? -1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

// Each case starts a Node process, which a busy machine can hold up for seconds.
describe.skipIf(!built)('vscode-ext-kit plan', { timeout: 30_000 }, () => {
  it('explains command dependencies and follows service factories without running them', () => {
    const result = run('plan', fixture('explain-plan.mjs'), '--explain', 'sample.format');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('sample.format (text editor, formatting)');
    expect(result.stdout).toContain('uses log -> framework.log');
    expect(result.stdout).toContain('inject formatter -> sample.formatter (singleton, formatting)');
    expect(result.stdout).toContain('  locale -> framework.localization');
    expect(result.stdout).not.toContain('create was called');
  });

  it('reports unknown command IDs without emitting a partial plan', () => {
    const result = run('plan', fixture('sample-plan.mjs'), '--explain', 'sample.missing');
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('sample.missing');
  });

  it.each([['--check'], ['--format', 'json']])('rejects --explain with %s', (...args) => {
    const result = run('plan', fixture('sample-plan.mjs'), '--explain', 'sample.refresh', ...args);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Use --explain with plan');
  });
  it('describes a plan as JSON, attributing each entry to its module', () => {
    const result = run('plan', fixture('sample-plan.mjs'), '--kit', kit);

    expect(result.code).toBe(0);
    const description = JSON.parse(result.stdout) as {
      name: string;
      services: { token: string; lifetime: string; moduleId: string }[];
      commands: { id: string; dependencies: Record<string, string>; moduleId: string }[];
      hostedServices: { id: string }[];
    };
    expect(description.name).toBe('sample');
    expect(description.services).toEqual([
      { token: 'sample.clock', lifetime: 'singleton', dependencies: {}, moduleId: 'projects' },
    ]);
    expect(description.commands[0]).toMatchObject({
      id: 'sample.refresh',
      dependencies: { clock: 'sample.clock', log: 'framework.log' },
      moduleId: 'projects',
    });
    expect(description.hostedServices.map((service) => service.id)).toEqual(['projects.index']);
  });

  it('draws the plan as a Mermaid graph with dependency edges', () => {
    const result = run('plan', fixture('sample-plan.mjs'), '--kit', kit, '--format', 'mermaid');

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('flowchart LR');
    expect(result.stdout).toContain('subgraph module_projects["projects"]');
    // The command depends on the module's own service and on a framework one;
    // both edges point at a node that exists.
    expect(result.stdout).toContain('cmd_sample_refresh -.-> svc_sample_clock');
    expect(result.stdout).toContain('cmd_sample_refresh -.-> svc_framework_log');
    expect(result.stdout).toContain('subgraph framework["framework services"]');
  });

  it('draws the same graph for Graphviz', () => {
    const result = run('plan', fixture('sample-plan.mjs'), '--kit', kit, '--format', 'dot');

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('digraph plan {');
    expect(result.stdout).toContain('subgraph "cluster_module_projects"');
    expect(result.stdout).toContain('"cmd_sample_refresh" -> "svc_sample_clock" [style=dashed];');
  });

  it.each(['mermaid', 'dot'])(
    'keeps distinct registrations and their dependencies in %s',
    (format) => {
      const result = run('plan', fixture('graph-plan.mjs'), '--format', format);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('svc_quick_history_2');
      expect(result.stdout).toContain('treeview_quick_history');
      expect(result.stdout).toContain('settings:quick');
      expect(result.stdout).toMatch(/treeview_quick_history"? (?:-\.->|->) "?svc_quick_history\b/u);
      expect(result.stdout).toMatch(/svc_quick_history"? (?:-->|->) "?svc_settings_quick\b/u);
    }
  );

  it.each(['mermaid', 'dot'])('draws an editor watcher and what it injects in %s', (format) => {
    const result = run('plan', fixture('graph-plan.mjs'), '--format', format);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('editor watcher');
    expect(result.stdout).toMatch(/watch_quick_follow"? (?:-\.->|->) "?svc_quick_history\b/u);
  });

  it.each(['mermaid', 'dot'])('points what drives a declared view at the view in %s', (format) => {
    const result = run('plan', fixture('graph-plan.mjs'), '--format', format);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/watch_quick_reveal"? (?:-\.->|->) "?treeview_quick_list\b/u);
    expect(result.stdout).toMatch(/watch_quick_reveal"? (?:-\.->|->) "?webview_quick_page\b/u);
    // It is the module's own, not something the framework supplied.
    expect(result.stdout).not.toContain('framework services');
  });

  it('exits 1 on --check when preflight rejects the plan, naming every problem', () => {
    const result = run('plan', fixture('broken-plan.mjs'), '--kit', kit, '--check');

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('COMMAND_HANDLER_CONFLICT sample.refresh (module second)');
    expect(result.stderr).toContain('only one handler per command id');
  });

  it('exits 0 on --check with a one-line summary when the plan is sound', () => {
    const result = run('plan', fixture('sample-plan.mjs'), '--kit', kit, '--check');

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(
      'plan ok: 1 module(s), 1 service(s), 1 command(s), 1 hosted service(s)'
    );
  });

  it('reads a bundle whose module reads a vscode value while it is being defined', async () => {
    // Bundled the way an extension ships. esbuild turns `import * as vscode`
    // into a copy of what `require('vscode')` exposes, and the module-scope
    // read meets that copy rather than the stand-in itself.
    const out = mkdtempSync(join(tmpdir(), 'ext-kit-cli-'));
    try {
      const bundle = join(out, 'extension.js');
      await build({
        entryPoints: [fixture('namespace-read.mjs')],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        external: ['vscode'],
        outfile: bundle,
        logLevel: 'silent',
      });

      const result = run('plan', bundle, '--kit', kit, '--check');

      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe(
        'plan ok: 1 module(s), 0 service(s), 0 command(s), 0 hosted service(s)'
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('explains what to export when the entry holds no plan', () => {
    const result = run('plan', fixture('../plan.test.ts'), '--kit', kit);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('could not load the plan');
  });

  it('treats an unknown option as a usage error', () => {
    const result = run('plan', fixture('sample-plan.mjs'), '--colour');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('unknown option --colour');
    expect(result.stderr).toContain('usage: vscode-ext-kit <command>');
  });
});
