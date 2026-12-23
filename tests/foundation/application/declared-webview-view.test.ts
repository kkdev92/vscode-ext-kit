/**
 * Definition, preflight and Test Host coverage for a webview view declared with
 * `defineWebviewView`: what its token injects and from when, what `resolve` is
 * told about the content it is asked for, what the types hold a message to, and
 * in which order it all goes again. A view described in place is covered with
 * the webviews; here only for what `resolve` is told.
 */
import { describe, expect, it } from 'vitest';

import { defineWebviewView } from '../../../src/capabilities/views/webview/definition.js';
import type { ManagedWebview } from '../../../src/capabilities/views/webview/host.js';
import type { WebviewRpcSchema } from '../../../src/capabilities/views/webview/rpc.js';
import type { ManagedWebviewView } from '../../../src/capabilities/views/webview/view.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { PreflightError } from '../../../src/foundation/internal/errors.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ModuleBuilder } from '../../../src/foundation/modules/definition.js';
import {
  CancellationReason,
  OperationCancelledError,
} from '../../../src/foundation/operations/cancellation.js';
import { serviceToken } from '../../../src/foundation/services/token.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import type { CreateTestHostOptions, TestHost } from '../../../src/testing/test-host.js';
import type { FakeWebviewView } from '../../../src/testing/fakes/fake-webview.js';

interface TaskSchema extends WebviewRpcSchema {
  hostEvents: { tasks: readonly string[] };
  hostRequests: { close: { params: string; result: boolean } };
}

const TaskView = defineWebviewView<TaskSchema>({
  id: 'sample.tasks',
  enableScripts: true,
  enableForms: true,
});
const SendTasks = defineCommandContract<readonly string[], void>({ id: 'sample.sendTasks' });

function hostOf(
  declare: (module: ModuleBuilder) => void,
  options: Omit<CreateTestHostOptions, 'plan'> = {}
): TestHost {
  const module = defineModule('tasks', (builder): undefined => {
    declare(builder);
    return undefined;
  });
  return createTestHost({
    ...options,
    plan: compileApplication({ name: 'sample', modules: [module] }),
  });
}

function onlyView(host: TestHost): FakeWebviewView {
  const [view, ...others] = host.webviews.views;
  if (view === undefined || others.length > 0) {
    throw new Error(`expected one view, found ${String(host.webviews.views.length)}`);
  }
  return view;
}

describe('a declared webview view', () => {
  it('is registered with its options, filled in, and driven through its token', async () => {
    const host = hostOf((module) => {
      module.webviews.addView(TaskView, {
        resolve: (content) => {
          content.setHtml('<ul></ul>');
        },
      });
      module.commands.handle(SendTasks, {
        inject: { view: TaskView.token },
        execute: async (_context, tasks, { view }) => {
          view.patch({ badge: { value: tasks.length, tooltip: 'open tasks' } });
          view.current?.rpc.emit('tasks', tasks);
          await view.show({ preserveFocus: true });
        },
      });
    });

    await host.start();
    try {
      const view = onlyView(host);
      expect([view.id, view.options]).toEqual([
        'sample.tasks',
        { enableScripts: true, enableForms: true },
      ]);

      // Before the user has opened it there is nobody to send to, and what it
      // was told is kept.
      await host.application.commands.execute(SendTasks, 'one');
      expect([view.posted, view.badge]).toEqual([[], undefined]);

      await view._reveal();
      expect(view.html).toBe('<ul></ul>');
      expect(view.badge).toEqual({ value: 1, tooltip: 'open tasks' });

      await host.application.commands.execute(SendTasks, 'one', 'two');
      expect(view.posted).toMatchObject([{ payload: ['one', 'two'] }]);
      expect(view.badge).toEqual({ value: 2, tooltip: 'open tasks' });
      expect(view.shown).toEqual([{ preserveFocus: true }, { preserveFocus: true }]);
    } finally {
      await host.stop();
    }
  });

  // What fills a view in is often a service that also uses the view later, so
  // the two have to be able to know each other.
  it('has its content there already when a service fills it in', async () => {
    class Tasks {
      readonly #view: ManagedWebviewView<TaskSchema>;
      constructor(view: ManagedWebviewView<TaskSchema>) {
        this.#view = view;
        view.patch({ description: 'none yet' });
      }
      draw(): void {
        this.#view.current?.setHtml('<p>drawn</p>');
      }
    }
    const TasksToken = serviceToken<Tasks>('sample.taskService');
    const host = hostOf((module) => {
      module.services.singleton(TasksToken, {
        inject: { view: TaskView.token },
        create: ({ view }) => new Tasks(view),
      });
      module.webviews.addView(TaskView, {
        inject: { tasks: TasksToken },
        resolve: (_content, { tasks }) => {
          tasks.draw();
        },
      });
    });

    await host.start();
    try {
      await onlyView(host)._reveal();

      expect(onlyView(host).html).toBe('<p>drawn</p>');
      expect(onlyView(host).description).toBe('none yet');
    } finally {
      await host.stop();
    }
  });

  it('lets a test put its own controller behind the token', async () => {
    const patched: unknown[] = [];
    const mine = {
      current: undefined,
      patch: (fields: unknown) => patched.push(fields),
      show: () => Promise.resolve(),
    } as unknown as ManagedWebviewView<TaskSchema>;
    const host = hostOf(
      (module) => {
        module.webviews.addView(TaskView, { resolve: () => undefined });
        module.commands.handle(SendTasks, {
          inject: { view: TaskView.token },
          execute: (_context, _args, { view }) => {
            view.patch({ title: 'Mine' });
          },
        });
      },
      {
        configureServices: (services) => {
          services.replaceSingleton(TaskView.token, () => mine);
        },
      }
    );

    await host.start();
    await host.application.commands.execute(SendTasks);
    await host.stop();

    expect(patched).toEqual([{ title: 'Mine' }]);
  });
});

/** Both ways to add a view, as one `resolve` is told the same by each. */
const WAYS: readonly (readonly [
  string,
  (
    module: ModuleBuilder,
    resolve: (content: ManagedWebview, context: { state: unknown; signal: AbortSignal }) => void
  ) => void,
])[] = [
  [
    'a declared webview view',
    (module, resolve) => {
      module.webviews.addView(defineWebviewView({ id: 'sample.tasks' }), {
        resolve: (content, _injected, context) => {
          resolve(content, context);
        },
      });
    },
  ],
  [
    'a webview view described in place',
    (module, resolve) => {
      module.webviews.addView({
        id: 'sample.tasks',
        resolve: (content, _injected, context) => {
          resolve(content, context);
        },
      });
    },
  ],
];

describe.each(WAYS)('what the resolve of %s is told', (_name, add) => {
  it('is what the content had saved', async () => {
    const states: unknown[] = [];
    const host = hostOf((module) => {
      add(module, (_content, { state }) => {
        states.push(state);
      });
    });
    await host.start();

    await onlyView(host)._reveal();
    onlyView(host)._hide();
    await onlyView(host)._reveal({ filter: 'open' });
    await host.stop();

    expect(states).toEqual([undefined, { filter: 'open' }]);
  });

  it('is a signal that aborts when that content is taken away, or the application stops', async () => {
    const signals: AbortSignal[] = [];
    const host = hostOf((module) => {
      add(module, (_content, { signal }) => {
        signals.push(signal);
      });
    });
    await host.start();

    await onlyView(host)._reveal();
    onlyView(host)._setVisible(false);
    expect(signals[0]?.aborted).toBe(false);
    onlyView(host)._hide();
    expect(signals[0]?.aborted).toBe(true);

    await onlyView(host)._reveal();
    expect(signals[1]?.aborted).toBe(false);
    await host.stop();
    expect(signals[1]?.aborted).toBe(true);
    // Which `isCancellation` and an operation's own error handling recognise.
    expect(signals[1]?.reason).toBeInstanceOf(OperationCancelledError);
    expect(signals[1]?.reason).toMatchObject({ reason: CancellationReason.ApplicationStopping });
  });
});

describe('the end of a declared webview view', () => {
  it('lets go of the content before its channel closes, and leaves nothing behind', async () => {
    let view: ManagedWebviewView<TaskSchema> | undefined;
    const seen: string[] = [];
    const host = hostOf((module) => {
      module.webviews.addView(TaskView, {
        resolve: (_content, _injected, { signal }) => {
          signal.addEventListener('abort', () => {
            seen.push(`content ${view?.current === undefined ? 'gone' : 'there'}`);
            // Work that finishes late has nothing to check first.
            view?.current?.rpc.emit('tasks', ['late']);
            view?.patch({ title: 'Late' });
          });
        },
      });
      module.commands.handle(SendTasks, {
        inject: { injected: TaskView.token },
        execute: (_context, _args, { injected }) => {
          view = injected;
        },
      });
    });
    await host.start();
    await host.application.commands.execute(SendTasks);
    await onlyView(host)._reveal();
    expect(view?.visible).toBe(true);

    await host.stop();

    expect(seen).toEqual(['content gone']);
    expect(view?.visible).toBe(false);
    expect(onlyView(host).posted).toEqual([]);
    expect(onlyView(host).title).toBeUndefined();
    expect(onlyView(host).registered).toBe(false);
    expect(host.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });

  it('settles a show that was waiting when activation fails', async () => {
    let waiting: Promise<void> | undefined;
    const Early = serviceToken<object>('sample.early');
    const host = hostOf((module) => {
      module.services.singleton(Early, {
        inject: { view: TaskView.token },
        create: ({ view }) => {
          waiting = view.show();
          throw new Error('not today');
        },
      });
      module.webviews.addView(TaskView, { inject: { early: Early }, resolve: () => undefined });
    });

    await expect(host.start()).rejects.toThrow('not today');
    await expect(waiting).resolves.toBeUndefined();
  });
});

describe('what the declaration is checked for', () => {
  it('says so when it is added without a resolve', () => {
    expect(() =>
      hostOf((module) => {
        module.webviews.addView(TaskView as never);
      })
    ).toThrow('Webview view "sample.tasks" in module "tasks" has no resolve.');
  });

  it('reports a token that is injected and a view nobody added', () => {
    let problems: readonly unknown[] = [];
    try {
      hostOf((module) => {
        module.commands.handle(SendTasks, {
          inject: { view: TaskView.token },
          execute: () => undefined,
        });
      });
    } catch (error) {
      problems = error instanceof PreflightError ? error.problems : [];
    }

    expect(problems).toMatchObject([
      { message: expect.stringContaining('webviewView:sample.tasks') },
    ]);
  });

  it('is frozen, and does not follow the options it was made from', () => {
    const options = { id: 'sample.tasks', enableScripts: true, localResourceRoots: ['media'] };
    const declared = defineWebviewView(options);

    options.enableScripts = false;
    options.localResourceRoots.push('elsewhere');

    expect(declared).toMatchObject({ enableScripts: true, localResourceRoots: ['media'] });
    expect(Object.isFrozen(declared)).toBe(true);
    expect(Object.isFrozen(declared.localResourceRoots)).toBe(true);
  });
});

/** Compiled, not run: the schema has to reach every place that names a message. */
export function typesOnly(module: ModuleBuilder, view: ManagedWebviewView<TaskSchema>): void {
  module.webviews.addView(TaskView, {
    resolve: (content, _injected, { state }) => {
      content.rpc.emit('tasks', ['one']);
      // @ts-expect-error -- not an event of this view
      content.rpc.emit('other', []);
      content.rpc.onRequest('close', (id) => id.length > 0);
      // @ts-expect-error -- what the content saved is to be checked first
      void state.filter;
    },
  });

  // @ts-expect-error -- not a payload of this event
  view.current?.rpc.emit('tasks', 1);
  // @ts-expect-error -- there may be no content
  view.current.setHtml('');
}
