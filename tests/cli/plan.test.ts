/**
 * The command-line tool, run as a consumer runs it: a child process, an entry
 * module, and whatever comes out on stdout, stderr and the exit code.
 *
 * The fixtures import the built output, because the tool resolves `vscode` to
 * a stand-in and that only matters for code that actually imports `vscode` —
 * the real adapters in `dist/`. `npm run typecheck` builds it; without it this
 * suite skips rather than failing on a missing file, and says so.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

/** Runs Node and captures everything, whichever way it exits. */
function runNode(...args: readonly string[]): Run {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { code: status ?? -1, stdout, stderr };
}

const run = (...args: readonly string[]): Run => runNode(cli, ...args);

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
    const result = run('plan', fixture('sample-plan.mjs'), '--explain', 'other.thing');
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('vscode-ext-kit: no command named "other.thing" in "sample"\n');
  });

  it.each(['sample.refrech', 'refresh', 'REFRESH'])(
    'names the command that %s is close to',
    (id) => {
      const result = run('plan', fixture('sample-plan.mjs'), '--explain', id);
      expect(result.code).toBe(2);
      expect(result.stderr).toBe(
        `vscode-ext-kit: no command named "${id}" in "sample"; did you mean sample.refresh?\n`
      );
    }
  );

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
    // Not even a warning of Node, which would come after what is wrong.
    expect(result.stderr).toBe('');
  });

  it('reads a plan on Node 22.12 to 22.14, which have no module.registerHooks()', () => {
    const older = "import module from 'node:module'; delete module.registerHooks;";
    const result = runNode(
      '--import',
      `data:text/javascript,${encodeURIComponent(older)}`,
      cli,
      'plan',
      fixture('sample-plan.mjs'),
      '--kit',
      kit,
      '--check'
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('plan ok: 1 module(s)');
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
    const result = run('plan', kit, '--kit', kit);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('exports no plan. Export the defineExtension result as "app"');
  });

  it('asks for the built file when a TypeScript entry cannot be loaded as it is', () => {
    const result = run('plan', fixture('../plan.test.ts'), '--kit', kit);

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^vscode-ext-kit: .+plan\.test\.ts could not be loaded: .+\n/u);
    expect(result.stderr).toContain('such as dist/extension.js');
    expect(result.stderr).not.toContain('    at ');
  });

  it('gives the whole error when an entry fails for a reason of its own', () => {
    const out = mkdtempSync(join(tmpdir(), 'ext-kit-cli-'));
    try {
      const entry = join(out, 'extension.mjs');
      writeFileSync(entry, "throw new Error('no configuration');\n", 'utf8');
      const result = run('plan', entry, '--kit', kit);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('could not load the plan.\nError: no configuration\n    at ');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('says in a line that an entry does not exist', () => {
    const result = run('plan', fixture('does-not-exist.js'));

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^vscode-ext-kit: .+does-not-exist\.js does not exist; .+\n$/u);
  });

  it.each([
    ['an unknown option', ['plan', 'entry.js', '--colour'], 'unknown option --colour'],
    ['an unknown command', ['plna', 'entry.js'], 'unknown command "plna"'],
    ['a missing entry', ['plan'], 'plan needs an <entry> module'],
  ])('ends with what is wrong, after the usage, for %s', (_name, args, says) => {
    const result = run(...args);

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^usage: vscode-ext-kit <command>/u);
    expect(result.stderr.trimEnd().split('\n').at(-1)).toContain(`vscode-ext-kit: ${says}`);
  });
});
