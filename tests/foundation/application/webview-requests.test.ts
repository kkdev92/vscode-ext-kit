/**
 * What a request from a page runs as: an operation, as the call of a command
 * does, whichever way the webview came about. On a Test Host, with the messages
 * that a page posts. How requests and answers find each other is covered with
 * the RPC channel.
 */
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { defineWebviewView } from '../../../src/capabilities/views/webview/definition.js';
import { Webviews } from '../../../src/capabilities/views/webview/host.js';
import type {
  ManagedWebview,
  ManagedWebviewRpc,
} from '../../../src/capabilities/views/webview/host.js';
import type { WebviewRpc, WebviewRpcSchema } from '../../../src/capabilities/views/webview/rpc.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ModuleBuilder } from '../../../src/foundation/modules/definition.js';
import type { OperationContext } from '../../../src/foundation/operations/context.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import type { TestHost } from '../../../src/testing/test-host.js';

interface Messages extends WebviewRpcSchema {
  hostRequests: { work: { params: string; result: string } };
}

/** What the extension does when the page asks for `work`. */
type Answer = (params: string, context: OperationContext) => string | Promise<string>;

/** The page's side of a fake webview. */
interface Page {
  readonly posted: readonly unknown[];
  _receive(message: unknown): void;
}

const Open = defineCommandContract<readonly [], void>({ id: 'sample.open' });

const hosts: TestHost[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
});

async function hostOf(declare: (module: ModuleBuilder) => void): Promise<TestHost> {
  const module = defineModule('pages', (builder): undefined => {
    declare(builder);
    return undefined;
  });
  const host = createTestHost({
    plan: compileApplication({ name: 'sample', modules: [module] }),
  });
  hosts.push(host);
  await host.start();
  return host;
}

function there<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error('there is no webview');
  }
  return value;
}

interface Opened {
  readonly host: TestHost;
  readonly page: Page;
}

/** Opens a panel whose page can ask for `work`. */
async function openPanel(
  answer: Answer,
  declare?: (module: ModuleBuilder) => void
): Promise<Opened> {
  const host = await hostOf((module) => {
    module.commands.handle(Open, {
      inject: { webviews: Webviews },
      execute: (_context, _args, { webviews }) => {
        webviews
          .openPanel<Messages>({ viewType: 'sample.page', title: 'Page' })
          .rpc.onRequest('work', answer);
      },
    });
    declare?.(module);
  });
  await host.application.commands.execute(Open);
  return { host, page: there(host.webviews.panels[0]) };
}

/** Every way a webview comes about, and the module that its requests belong to. */
const WAYS: readonly (readonly [
  string,
  { readonly open: (answer: Answer) => Promise<Opened>; readonly moduleId: string | undefined },
])[] = [
  [
    'a declared view',
    {
      moduleId: 'pages',
      open: async (answer) => {
        const host = await hostOf((module) => {
          module.webviews.addView(defineWebviewView<Messages>({ id: 'sample.page' }), {
            resolve: (content) => {
              content.rpc.onRequest('work', answer);
            },
          });
        });
        const view = there(host.webviews.views[0]);
        await view._reveal();
        return { host, page: view };
      },
    },
  ],
  [
    'a view described in place',
    {
      moduleId: 'pages',
      open: async (answer) => {
        const host = await hostOf((module) => {
          module.webviews.addView<ManagedWebview<Messages>>({
            id: 'sample.page',
            resolve: (content) => {
              content.rpc.onRequest('work', answer);
            },
          });
        });
        const view = there(host.webviews.views[0]);
        await view._reveal();
        return { host, page: view };
      },
    },
  ],
  // The service that opens a panel is one for the whole application.
  ['an opened panel', { moduleId: undefined, open: (answer) => openPanel(answer) }],
  [
    'a restored panel',
    {
      moduleId: 'pages',
      open: async (answer) => {
        const host = await hostOf((module) => {
          module.webviews.restorePanel({
            viewType: 'sample.page',
            restore: (panel) => {
              panel.rpc.onRequest('work' as never, answer as never);
            },
          });
        });
        return {
          host,
          page: await there(host.webviews.serializers[0])._restore(undefined),
        };
      },
    },
  ],
];

const ask = (params: string, id = '1'): unknown => ({ k: 'req', id, method: 'work', params });

/** Waits for the page to be told as many answers as this. */
const answers = async (page: Page, count = 1): Promise<readonly unknown[]> => {
  await vi.waitFor(() => {
    expect(page.posted).toHaveLength(count);
  });
  return page.posted;
};

describe.each(WAYS)('a request from the page of %s', (_name, { open, moduleId }) => {
  it('is an operation, with what the handler of a command has', async () => {
    const contexts: OperationContext[] = [];
    const { host, page } = await open((params, context) => {
      contexts.push(context);
      context.logger.info('at work', { params });
      context.notify.info(`Done with ${params}`, { wait: false });
      return params.toUpperCase();
    });

    page._receive(ask('a'));

    expect(await answers(page)).toEqual([{ k: 'res', id: '1', ok: true, result: 'A' }]);
    expect(contexts[0]).toMatchObject({ kind: 'webview-request', name: 'sample.page:work' });
    expect(host.notifications.shown.map(({ message }) => message)).toEqual(['Done with a']);
    const fields = host.logs.entries.find(({ message }) => message === 'at work')?.fields;
    expect(fields).toMatchObject({
      params: 'a',
      operationKind: 'webview-request',
      operationName: 'sample.page:work',
    });
    expect(fields?.['moduleId']).toBe(moduleId);
    expect(host.events.filter((event) => event.startsWith('operation.')).slice(-2)).toEqual([
      'operation.started',
      'operation.completed',
    ]);
  });

  it('is cancelled with the application', async () => {
    const signals: AbortSignal[] = [];
    const { host, page } = await open((_params, { signal }) => {
      signals.push(signal);
      return new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => {
          resolve('stopped');
        });
      });
    });
    page._receive(ask('a'));
    await vi.waitFor(() => {
      expect(signals).toHaveLength(1);
    });
    expect(signals[0]?.aborted).toBe(false);

    await host.stop();

    expect(signals[0]?.aborted).toBe(true);
    expect(host.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });
});

describe('a request from a page', () => {
  it('takes its question back when the page gives it up', async () => {
    const { host, page } = await openPanel(
      async (params, context) => (await context.ask.text({ prompt: params })) ?? 'no answer'
    );
    page._receive(ask('Name'));
    await vi.waitFor(() => {
      expect(host.quickInput.inputBoxes).toHaveLength(1);
    });
    expect(host.quickInput.inputBoxes[0]?.disposed).toBe(false);

    page._receive({ k: 'cancel', id: '1' });

    expect(host.quickInput.inputBoxes[0]?.disposed).toBe(true);
  });

  it('is cancelled when its panel is closed', async () => {
    const signals: AbortSignal[] = [];
    const { host, page } = await openPanel((_params, { signal }) => {
      signals.push(signal);
      return new Promise<string>(() => undefined);
    });
    page._receive(ask('a'));
    await vi.waitFor(() => {
      expect(signals).toHaveLength(1);
    });

    host.webviews.panels[0]?._close();

    expect(signals[0]?.aborted).toBe(true);
  });

  it('has not failed when it ends because the page gave it up', async () => {
    const { host, page } = await openPanel(
      (_params, { signal }) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(signal.reason as Error);
          });
        })
    );
    page._receive(ask('a'));
    await vi.waitFor(() => {
      expect(host.events.at(-1)).toBe('operation.started');
    });

    page._receive({ k: 'cancel', id: '1' });
    await answers(page);

    expect(host.events.at(-1)).toBe('operation.cancelled');
    expect(host.logs.entries.filter(({ level }) => level === 'error')).toEqual([]);
  });

  it('that fails is in the log, and the page is told why', async () => {
    const { host, page } = await openPanel(() => {
      throw new RangeError('no such project');
    });

    page._receive(ask('a'));

    expect(await answers(page)).toMatchObject([
      { k: 'res', id: '1', ok: false, error: { name: 'RangeError', message: 'no such project' } },
    ]);
    expect(host.logs.entries.filter(({ level }) => level === 'error')).toMatchObject([
      { message: 'operation failed', fields: { operationName: 'sample.page:work' } },
    ]);
  });

  it('is turned away while the application stops', async () => {
    const asked: string[] = [];
    const opened: Page[] = [];
    const { host, page } = await openPanel(
      (params) => {
        asked.push(params);
        return params;
      },
      (module) => {
        module.hostedServices.add({
          id: 'sample.late',
          start: () => undefined,
          // Its panel closes with the services, which are still there now.
          stop: async () => {
            opened[0]?._receive(ask('late', '2'));
            await answers(there(opened[0]));
          },
        });
      }
    );
    opened.push(page);

    await host.stop();

    expect(asked).toEqual([]);
    expect(page.posted).toMatchObject([
      { k: 'res', id: '2', ok: false, error: { name: 'OperationCancelledError' } },
    ]);
  });
});

/** Compiled, not run: a function that takes any channel takes this one. */
export function typesOnly(rpc: ManagedWebviewRpc<Messages>): void {
  const wider: WebviewRpc<Messages> = rpc;
  // What was written for a channel with nothing but a signal goes on as it is.
  wider.onRequest('work', (params, { signal }) => (signal.aborted ? '' : params));
  rpc.onRequest('work', (params, context) => {
    expectTypeOf(context).toEqualTypeOf<OperationContext>();
    return params;
  });
  wider.onRequest('work', (_params, context) => {
    // @ts-expect-error -- the channel over a webview of one's own belongs to no application.
    void context.logger;
    return '';
  });
}
