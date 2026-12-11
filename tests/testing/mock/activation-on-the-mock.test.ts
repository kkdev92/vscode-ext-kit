import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createVSCodeMock } from '../../../src/testing/mock/vscode-mock.js';

/**
 * A whole extension, activated against the mock kit.
 *
 * The gap this fills was found by migrating a real extension: it loads its
 * built bundle with `vscode` replaced by this mock and calls `activate()`. That
 * failed on `vscode.UIKind.Web` being undefined — the framework reads
 * `env.uiKind` and `workspace.isTrusted` at activation for runtime preflight,
 * and the mock had neither.
 *
 * Testing the individual fields would not have caught it: what matters is that
 * an application built on `defineExtension` starts here at all, so that is what
 * this asserts.
 *
 * This is a wiring smoke test for the low-level module mock, not a substitute
 * for TestHost or an Extension Host. Extend it when composition-root activation
 * begins to require another `vscode` namespace member; detailed behavior of
 * that member belongs in a focused mock/adapter contract test.
 */
const mock = vi.hoisted(() => ({
  current: undefined as ReturnType<typeof createVSCodeMock> | undefined,
}));

vi.mock('vscode', () => {
  mock.current ??= createVSCodeMock(vi);
  return mock.current;
});

const { defineCommandContract } = await import('../../../src/foundation/commands/contract.js');
const { defineModule } = await import('../../../src/foundation/modules/definition.js');
const { defineSettings, setting } = await import('../../../src/foundation/settings/definition.js');
const { defineStorage } = await import('../../../src/capabilities/storage/definition.js');
const { FRAMEWORK_SERVICES } = await import('../../../src/foundation/application/plan.js');
const { defineExtension } = await import('../../../src/vscode/foundation/extension.js');
const { createMockExtensionContext } = await import('../../../src/testing/mock/mock-factories.js');

const Ping = defineCommandContract<readonly [], string>({ id: 'sample.ping' });

const Options = defineSettings({
  section: 'sample',
  values: { limit: setting.number({ default: 5 }) },
});

const Recent = defineStorage<readonly string[]>({
  key: 'sample.recent',
  scope: 'global',
  defaultValue: [],
});

describe('an application on the mock kit', () => {
  beforeEach(() => {
    mock.current = undefined;
  });

  it('activates, serves a command and stops', async () => {
    const started: string[] = [];
    const module = defineModule('sample', (builder): undefined => {
      builder.settings.add(Options);
      builder.storage.add(Recent);
      builder.commands.handle(Ping, () => 'pong');
      builder.hostedServices.add({
        id: 'sample.worker',
        start: () => {
          started.push('start');
        },
        stop: () => {
          started.push('stop');
        },
      });
      return undefined;
    });

    const app = defineExtension({ name: 'Sample', modules: [module] });
    const context = createMockExtensionContext(vi);

    await app.activate(context);
    try {
      expect(started).toEqual(['start']);
      await expect(app.commands.execute(Ping)).resolves.toBe('pong');
    } finally {
      await app.deactivate();
    }
    expect(started).toEqual(['start', 'stop']);
  });

  it('supplies what is behind every framework service', async () => {
    // The composition root builds each capability by hand. A service that was
    // added to the framework and left out there starts fine and fails at its
    // first injection, in the editor; resolving all of them here notices.
    const Probe = defineCommandContract<readonly [], readonly string[]>({ id: 'sample.probe' });
    const module = defineModule('sample', (builder): undefined => {
      builder.commands.handle(Probe, {
        inject: Object.fromEntries(FRAMEWORK_SERVICES.map((token) => [token.id, token])),
        execute: (_context, _args, services) =>
          Object.entries(services)
            .filter(([, service]) => service !== undefined)
            .map(([id]) => id),
      });
      return undefined;
    });

    const app = defineExtension({ name: 'Sample', modules: [module] });
    await app.activate(createMockExtensionContext(vi));
    try {
      await expect(app.commands.execute(Probe)).resolves.toEqual(
        FRAMEWORK_SERVICES.map((token) => token.id)
      );
    } finally {
      await app.deactivate();
    }
  });

  it('starts with a timeline provider behind a raw registration, and releases it', async () => {
    // The framework has no declaration for the Timeline view, so an extension
    // registers its provider through the escape hatch. Binding that application
    // calls the registration, which the mock has to answer for the host to
    // start at all.
    const vscode = (await import('vscode')) as unknown as ReturnType<typeof createVSCodeMock>;
    const module = defineModule('sample', (builder): undefined => {
      builder.raw.register({
        id: 'sample.history',
        bind: ({ registrations }): undefined => {
          registrations.own(
            vscode.workspace.registerTimelineProvider('sample.history', 'Sample History', 'file', {
              provideTimeline: () => ({ items: [new vscode.TimelineItem('Saved', 0)] }),
            })
          );
          return undefined;
        },
      });
      return undefined;
    });

    const app = defineExtension({ name: 'Sample', modules: [module] });
    await app.activate(createMockExtensionContext(vi));

    const registered = vi.mocked(vscode.workspace.registerTimelineProvider).mock.results[0];
    const registration = registered?.value as { dispose: () => void } | undefined;
    expect(registration?.dispose).not.toHaveBeenCalled();

    await app.deactivate();
    expect(registration?.dispose).toHaveBeenCalledTimes(1);
  });

  it('starts with an editor watcher declared, and ends its subscriptions with it', async () => {
    // A declared watcher subscribes while its module binds, to the editor
    // events of `window` and the document events of `workspace`. Each of the
    // six has to be there for the host to start at all.
    const vscode = (await import('vscode')) as unknown as ReturnType<typeof createVSCodeMock>;
    const module = defineModule('sample', (builder): undefined => {
      builder.editorWatchers.add({
        id: 'sample.follow',
        events: ['active', 'selection', 'open', 'change', 'save', 'close'],
        handle: () => undefined,
      });
      return undefined;
    });

    const app = defineExtension({ name: 'Sample', modules: [module] });
    await app.activate(createMockExtensionContext(vi));

    const subscriptions = [
      vscode.window.onDidChangeActiveTextEditor,
      vscode.window.onDidChangeTextEditorSelection,
      vscode.workspace.onDidOpenTextDocument,
      vscode.workspace.onDidChangeTextDocument,
      vscode.workspace.onDidSaveTextDocument,
      vscode.workspace.onDidCloseTextDocument,
    ].map((event) => {
      expect(event).toHaveBeenCalledTimes(1);
      return vi.mocked(event).mock.results[0]?.value as { dispose: () => void };
    });
    for (const subscription of subscriptions) {
      expect(subscription.dispose).not.toHaveBeenCalled();
    }

    await app.deactivate();
    for (const subscription of subscriptions) {
      expect(subscription.dispose).toHaveBeenCalledTimes(1);
    }
  });

  it('lets an extension look itself up', async () => {
    const vscode = (await import('vscode')) as unknown as ReturnType<typeof createVSCodeMock>;

    // Empty by default: the mock does not know what is installed.
    expect(vscode.extensions.getExtension('sample.extension')).toBeUndefined();

    vscode.extensions.all.push({
      id: 'sample.extension',
      packageJSON: { version: '1.2.3' },
    } as unknown as (typeof vscode.extensions.all)[number]);

    const found = vscode.extensions.getExtension('sample.extension');
    expect((found?.packageJSON as { version?: string } | undefined)?.version).toBe('1.2.3');
  });

  it('reports the host environment runtime preflight checks', async () => {
    const seen: unknown[] = [];
    const module = defineModule('sample', (builder): undefined => {
      builder.commands.handle(Ping, () => 'pong');
      return undefined;
    });

    const app = defineExtension({
      name: 'Sample',
      modules: [module],
      onDiagnostic: (diagnostic) => seen.push(diagnostic),
    });

    // A desktop, trusted, folderless host — the default an extension developer
    // gets without configuring anything.
    await app.activate(createMockExtensionContext(vi));
    await app.deactivate();

    // Preflight ran without an error diagnostic, which it cannot do if reading
    // the environment throws.
    expect(
      seen.filter((entry) => String((entry as { event?: string }).event).includes('preflight'))
    ).toEqual([]);
  });
});
