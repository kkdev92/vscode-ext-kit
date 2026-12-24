/**
 * What a protocol does with the messages of a page: one that fails its check
 * reaches nobody, and who sent it or waits for it is told why. On a Test Host,
 * for each way a webview with a protocol comes about.
 */
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { s } from '../../../src/capabilities/core/schema.js';
import { defineWebviewView } from '../../../src/capabilities/views/webview/definition.js';
import { Webviews } from '../../../src/capabilities/views/webview/host.js';
import type {
  ManagedWebview,
  ManagedWebviewPanel,
  WebviewService,
} from '../../../src/capabilities/views/webview/host.js';
import { defineWebviewProtocol } from '../../../src/capabilities/views/webview/messages.js';
import type { WebviewRpcSchema } from '../../../src/capabilities/views/webview/rpc.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ModuleBuilder } from '../../../src/foundation/modules/definition.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import type { TestHost } from '../../../src/testing/test-host.js';

interface Messages extends WebviewRpcSchema {
  hostRequests: {
    rename: { params: { name: string }; result: string };
    refresh: { params: null; result: string };
  };
  webviewRequests: {
    size: { params: null; result: { width: number } };
    focus: { params: null; result: void };
  };
  webviewEvents: { selected: { id: string }; ready: null };
  hostEvents: { progress: number };
  state: { draft: string };
}

const checks = {
  hostRequests: { rename: s.object({ name: s.string() }) },
  webviewRequests: { size: s.object({ width: s.number() }) },
  webviewEvents: { selected: s.object({ id: s.string() }) },
  state: s.object({ draft: s.string() }),
};
const Protocol = defineWebviewProtocol<Messages>(checks);

type Content = ManagedWebview<Messages>;

/** The page's side of a fake webview. */
interface Page {
  readonly posted: readonly unknown[];
  _receive(message: unknown): void;
}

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

type Open = (use: (content: Content) => void) => Promise<{ host: TestHost; page: Page }>;

const Show = defineCommandContract<readonly [], void>({ id: 'sample.show' });

const PageView = defineWebviewView({ id: 'sample.page', protocol: Protocol });

const WAYS: readonly (readonly [string, Open])[] = [
  [
    'a view',
    async (use) => {
      const host = await hostOf((module) => {
        module.webviews.addView(PageView, { resolve: use });
      });
      const view = there(host.webviews.views[0]);
      await view._reveal();
      return { host, page: view };
    },
  ],
  [
    'an opened panel',
    async (use) => {
      const host = await hostOf((module) => {
        module.commands.handle(Show, {
          inject: { webviews: Webviews },
          execute: (_context, _args, { webviews }) => {
            use(webviews.openPanel({ viewType: 'sample.page', title: 'Page', protocol: Protocol }));
          },
        });
      });
      await host.application.commands.execute(Show);
      return { host, page: there(host.webviews.panels[0]) };
    },
  ],
  [
    'a restored panel',
    async (use) => {
      const host = await hostOf((module) => {
        module.webviews.restorePanel({
          viewType: 'sample.page',
          protocol: Protocol,
          restore: use,
        });
      });
      const page = await there(host.webviews.serializers[0])._restore(undefined);
      return { host, page };
    },
  ],
];

const warnings = (host: TestHost): unknown[] =>
  host.logs.entries
    .filter(({ level }) => level === 'warn')
    .map(({ message, fields }) => [message, fields?.['webview'], fields?.['reason']]);

const INVALID = 'webview message is invalid; not passed on';

describe.each(WAYS)('the protocol of %s', (_name, open) => {
  it('hands everything on as its check returns it', async () => {
    const received: unknown[] = [];
    const contents: Content[] = [];
    const { host, page } = await open((content) => {
      contents.push(content);
      content.rpc.onRequest('rename', (params) => {
        received.push(params);
        return 'renamed';
      });
      content.rpc.onEvent('selected', (payload) => {
        received.push(payload);
      });
    });

    page._receive({ k: 'req', id: '1', method: 'rename', params: { name: 'a', more: 1 } });
    await vi.waitFor(() => {
      expect(page.posted).toEqual([{ k: 'res', id: '1', ok: true, result: 'renamed' }]);
    });
    page._receive({ k: 'ev', event: 'selected', payload: { id: 'b', more: 1 } });
    expect(received).toEqual([{ name: 'a' }, { id: 'b' }]);

    const size = there(contents[0]).rpc.request('size', null);
    page._receive({ k: 'res', id: '0', ok: true, result: { width: 3, more: 1 } });
    await expect(size).resolves.toEqual({ width: 3 });
    expect(warnings(host)).toEqual([]);
  });

  it('answers a request that fails its check, and starts no operation for it', async () => {
    const asked = vi.fn(() => 'renamed');
    const { host, page } = await open(({ rpc }) => {
      rpc.onRequest('rename', asked);
    });
    const before = host.events.length;

    page._receive({ k: 'req', id: '1', method: 'rename', params: { name: 1 } });

    const reason = 'Invalid params of "rename" (params.name: must be a string).';
    await vi.waitFor(() => {
      expect(page.posted).toMatchObject([
        { k: 'res', id: '1', ok: false, error: { message: reason } },
      ]);
    });
    expect(asked).not.toHaveBeenCalled();
    expect(host.events.slice(before)).toEqual([]);
    expect(warnings(host)).toEqual([[INVALID, 'sample.page', reason]]);
  });

  it('drops an event that fails its check, and goes on with the next', async () => {
    const selected: string[] = [];
    const { host, page } = await open(({ rpc }) => {
      rpc.onEvent('selected', ({ id }) => {
        selected.push(id);
      });
    });

    page._receive({ k: 'ev', event: 'selected', payload: { id: 1 } });
    page._receive({ k: 'ev', event: 'selected', payload: { id: 'a' } });

    expect(selected).toEqual(['a']);
    expect(warnings(host)).toEqual([
      [INVALID, 'sample.page', 'Invalid payload of "selected" (payload.id: must be a string).'],
    ]);
  });

  it('fails a request of the extension whose answer fails its check', async () => {
    const contents: Content[] = [];
    const { page } = await open((content) => {
      contents.push(content);
    });
    const { rpc } = there(contents[0]);

    const sizes = Promise.allSettled([rpc.request('size', null), rpc.request('size', null)]);
    page._receive({ k: 'res', id: '0', ok: true, result: { width: 'all' } });
    page._receive({ k: 'res', id: '1', ok: true, result: { width: 3 } });

    expect(await sizes).toMatchObject([
      {
        status: 'rejected',
        reason: {
          code: 'WEBVIEW_MESSAGE_INVALID',
          kind: 'validation',
          message: 'Invalid result of "size" (result.width: must be a number).',
        },
      },
      { status: 'fulfilled', value: { width: 3 } },
    ]);
  });

  it('lets nothing through where the messages say that there is nothing', async () => {
    const handled: unknown[] = [];
    const contents: Content[] = [];
    const { page } = await open((content) => {
      contents.push(content);
      content.rpc.onRequest('refresh', (params) => {
        handled.push(params);
        return 'done';
      });
      content.rpc.onEvent('ready', (payload) => {
        handled.push(payload);
      });
    });

    page._receive({ k: 'ev', event: 'ready', payload: null });
    page._receive({ k: 'ev', event: 'ready', payload: { path: '/' } });
    page._receive({ k: 'req', id: '1', method: 'refresh' });
    page._receive({ k: 'req', id: '2', method: 'refresh', params: '/' });

    await vi.waitFor(() => {
      expect(page.posted).toHaveLength(2);
    });
    expect(handled).toEqual([null, undefined]);
    expect(page.posted).toContainEqual({ k: 'res', id: '1', ok: true, result: 'done' });
    expect(page.posted).toContainEqual(
      expect.objectContaining({
        id: '2',
        ok: false,
        error: expect.objectContaining({
          message:
            'Invalid params of "refresh" (must be undefined or null, ' +
            'as the protocol has no check for it).',
        }) as unknown,
      })
    );

    const focused = there(contents[0]).rpc.request('focus', null);
    page._receive({ k: 'res', id: '0', ok: true });
    await expect(focused).resolves.toBeUndefined();
  });
});

describe('what a page saved', () => {
  /** Hands a view and a restored panel each of `saved`, and returns what they were told. */
  const handed = async (
    ...saved: readonly unknown[]
  ): Promise<{ told: unknown[]; host: TestHost }> => {
    const told: unknown[] = [];
    const host = await hostOf((module) => {
      module.webviews.addView(PageView, {
        resolve: (_content, _injected, { state }) => {
          told.push(state);
        },
      });
      module.webviews.restorePanel({
        viewType: 'sample.page',
        protocol: Protocol,
        restore: (_panel, state) => {
          told.push(state);
        },
      });
    });
    for (const state of saved) {
      const view = there(host.webviews.views[0]);
      await view._reveal(state);
      view._hide();
      await there(host.webviews.serializers[0])._restore(state);
    }
    return { told, host };
  };

  it('is handed on as its check returns it', async () => {
    const { told, host } = await handed({ draft: 'a', from: 'an earlier version' });

    expect(told).toEqual([{ draft: 'a' }, { draft: 'a' }]);
    expect(warnings(host)).toEqual([]);
  });

  it('is left out when it fails its check', async () => {
    const { told, host } = await handed({ text: 'from an earlier version' });

    const warning = [
      'webview state is invalid; left out',
      'sample.page',
      'Invalid state (state.draft: must be a string).',
    ];
    expect(told).toEqual([undefined, undefined]);
    expect(warnings(host)).toEqual([warning, warning]);
  });

  it('is nothing to warn of when there is none', async () => {
    const { told, host } = await handed(undefined);

    expect(told).toEqual([undefined, undefined]);
    expect(warnings(host)).toEqual([]);
  });
});

describe('a protocol', () => {
  it('is not passed on to the platform', async () => {
    const { host } = await there(WAYS[1])[1](() => undefined);

    expect(host.webviews.panels[0]?.request).toEqual({ viewType: 'sample.page', title: 'Page' });
    expect(PageView.protocol).toBe(Protocol);
    const views = await hostOf((module) => {
      module.webviews.addView(PageView, { resolve: () => undefined });
    });
    expect(views.webviews.views[0]?.options).toEqual({});
  });

  it('has a message of any name, also one that is a member of every object', async () => {
    interface Named extends WebviewRpcSchema {
      webviewEvents: { toString: null };
    }
    const received: unknown[] = [];
    const host = await hostOf((module) => {
      module.webviews.addView(
        defineWebviewView({ id: 'sample.page', protocol: defineWebviewProtocol<Named>({}) }),
        {
          resolve: ({ rpc }) => {
            rpc.onEvent('toString', (payload) => {
              received.push(payload);
            });
          },
        }
      );
    });
    const view = there(host.webviews.views[0]);
    await view._reveal();

    view._receive({ k: 'ev', event: 'toString', payload: null });
    view._receive({ k: 'ev', event: 'toString', payload: 'text' });

    expect(received).toEqual([null]);
  });

  it('cannot be changed after it has been declared', () => {
    const given = { hostRequests: { rename: s.object({ name: s.string() }) } };
    const protocol = defineWebviewProtocol<Pick<Messages, 'hostRequests'>>(given);

    given.hostRequests.rename = s.object({ name: s.fallback(s.string(), '') });

    expect(protocol.hostRequests['rename']).not.toBe(given.hostRequests.rename);
    expect(Object.isFrozen(protocol)).toBe(true);
    expect(Object.isFrozen(protocol.hostRequests)).toBe(true);
  });
});

/** Compiled, not run: what the type of the messages asks of a protocol, and what it gives. */
export function typesOnly(module: ModuleBuilder, webviews: WebviewService): void {
  const { hostRequests, webviewRequests, webviewEvents, state } = checks;

  // Everything that a page sends has a check.
  // @ts-expect-error -- none for the params of `rename`
  defineWebviewProtocol<Messages>({ webviewRequests, webviewEvents, state });
  defineWebviewProtocol<Messages>({
    // @ts-expect-error -- none for the params of `rename`
    hostRequests: {},
    webviewRequests,
    webviewEvents,
    state,
  });
  // @ts-expect-error -- none for what the page saved
  defineWebviewProtocol<Messages>({ hostRequests, webviewRequests, webviewEvents });
  defineWebviewProtocol<Messages>({
    // @ts-expect-error -- the check of something else
    hostRequests: { rename: s.string() },
    webviewRequests,
    // @ts-expect-error -- `ready` carries nothing
    webviewEvents: { ...webviewEvents, ready: s.unknown() },
    state,
  });

  // A page that sends nothing needs none, whether the messages leave that open or say so.
  interface Open extends WebviewRpcSchema {
    hostEvents: { progress: number };
  }
  defineWebviewProtocol<Open>({});
  defineWebviewProtocol<{ hostEvents: { progress: number } }>({});
  defineWebviewProtocol<{ webviewEvents: { ready: null } }>({});

  // Any type but those of nothing is something to check.
  interface Loose extends WebviewRpcSchema {
    webviewEvents: { any: ReturnType<JSON['parse']>; unknown: unknown; maybe: string | null };
  }
  const [any, unknown, maybe] = [s.unknown(), s.unknown(), s.nullable(s.string())];
  defineWebviewProtocol<Loose>({ webviewEvents: { any, unknown, maybe } });
  // @ts-expect-error -- none for `any`
  defineWebviewProtocol<Loose>({ webviewEvents: { unknown, maybe } });
  // @ts-expect-error -- none for `unknown`
  defineWebviewProtocol<Loose>({ webviewEvents: { any, maybe } });
  // @ts-expect-error -- none for `maybe`
  defineWebviewProtocol<Loose>({ webviewEvents: { any, unknown } });

  // A state with nothing but optional fields is not to be forgotten either.
  interface Saved extends WebviewRpcSchema {
    state: { draft?: string };
  }
  // @ts-expect-error -- none for the state
  defineWebviewProtocol<Saved>({});

  // The protocol says what the messages are, wherever it is handed over.
  const panel = webviews.openPanel({ viewType: 'sample.page', title: 'Page', protocol: Protocol });
  expectTypeOf(panel).toEqualTypeOf<ManagedWebviewPanel<Messages>>();
  webviews.openPanel<{ hostEvents: { other: null } }>({
    viewType: 'sample.page',
    title: 'Page',
    // @ts-expect-error -- the protocol of other messages
    protocol: Protocol,
  });

  // A view is handed what its page saved, so what the messages say of it is checked.
  // @ts-expect-error -- no protocol
  defineWebviewView<Messages>({ id: 'sample.page' });
  defineWebviewView<Omit<Messages, 'state'>>({ id: 'sample.page' });

  module.webviews.addView(PageView, {
    resolve: (content, _injected, context) => {
      expectTypeOf(content).toEqualTypeOf<Content>();
      expectTypeOf(context.state).toEqualTypeOf<{ draft: string } | undefined>();
    },
  });
  module.webviews.restorePanel({
    viewType: 'sample.page',
    protocol: Protocol,
    inject: { webviews: Webviews },
    restore: (restored, saved, injected) => {
      expectTypeOf(restored).toEqualTypeOf<ManagedWebviewPanel<Messages>>();
      expectTypeOf(saved).toEqualTypeOf<{ draft: string } | undefined>();
      expectTypeOf(injected.webviews).toEqualTypeOf<WebviewService>();
    },
  });

  // Without one, or where the messages do not speak of it, it is still to be looked at.
  module.webviews.restorePanel({
    viewType: 'sample.page',
    restore: (_panel, saved) => {
      expectTypeOf(saved).toBeUnknown();
    },
  });
  module.webviews.addView(defineWebviewView({ id: 'sample.other' }), {
    resolve: (_content, _injected, context) => {
      expectTypeOf(context.state).toBeUnknown();
    },
  });
}
