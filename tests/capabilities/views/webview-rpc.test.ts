/**
 * In-memory protocol integration suite wiring the real host and browser RPC
 * endpoints back-to-back. It protects bidirectional correlation, cancellation,
 * delivery failure, error revival, disposal, listener independence, malformed
 * envelope rejection, and unhandled-rejection containment. It is not a native
 * Extension Host transport test; adapter conformance remains a separate lane.
 */
import { describe, expect, it, vi } from 'vitest';

import { createWebviewRpc } from '../../../src/capabilities/views/webview/rpc.js';
import type { WebviewLike } from '../../../src/capabilities/views/webview/rpc.js';
import { createWebviewRpcClient } from '../../../src/capabilities/webview-client/index.js';
import type {
  MessageEventLike,
  MessageTargetLike,
} from '../../../src/capabilities/webview-client/index.js';

// Node globals the repo's tsconfig deliberately omits (the runtime core must
// not reach them), declared locally for this test.
declare const process: {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
};

/**
 * Lets the loopback settle.
 *
 * Both directions hop through `queueMicrotask`, and `postMessage` returns a
 * promise, so a delivery takes an unspecified number of microtask ticks. One
 * macrotask drains all of them, which makes this exact rather than a guess at a
 * tick count — and naming it keeps the intent from reading as an arbitrary
 * sleep.
 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A loopback pair: the host's WebviewLike delivers into the client's message
 * target, and the client's vscodeApi delivers into the host's listener —
 * the two real endpoints wired exactly as VS Code wires them.
 */
function createLoopback() {
  const hostListeners = new Set<(message: unknown) => void>();
  const clientListeners = new Set<(event: MessageEventLike) => void>();
  let deliverToClient = true;

  const hostWebview: WebviewLike = {
    postMessage(message: unknown): Promise<boolean> {
      if (!deliverToClient) {
        return Promise.resolve(false);
      }
      // Structured-clone boundary: queueMicrotask keeps ordering realistic.
      queueMicrotask(() => {
        for (const listener of [...clientListeners]) {
          listener({ data: message });
        }
      });
      return Promise.resolve(true);
    },
    onDidReceiveMessage(listener: (message: unknown) => void) {
      hostListeners.add(listener);
      return { dispose: () => hostListeners.delete(listener) };
    },
  };

  const clientTarget: MessageTargetLike = {
    addEventListener: (_type, listener) => clientListeners.add(listener),
    removeEventListener: (_type, listener) => clientListeners.delete(listener),
  };
  const clientApi = {
    postMessage(message: unknown): void {
      queueMicrotask(() => {
        for (const listener of [...hostListeners]) {
          listener(message);
        }
      });
    },
  };

  return {
    hostWebview,
    clientTarget,
    clientApi,
    stopDelivering: () => {
      deliverToClient = false;
    },
    injectToHost: (message: unknown) => {
      for (const listener of [...hostListeners]) {
        listener(message);
      }
    },
    injectToClient: (message: unknown) => {
      for (const listener of [...clientListeners]) {
        listener({ data: message });
      }
    },
  };
}

function createPair() {
  const loop = createLoopback();
  const host = createWebviewRpc(loop.hostWebview);
  const client = createWebviewRpcClient({ vscodeApi: loop.clientApi, target: loop.clientTarget });
  return { ...loop, host, client };
}

describe('webview RPC end to end', () => {
  it('routes requests host → webview and back with typed results', async () => {
    const { host, client } = createPair();
    client.onRequest('getSelection', (params) => ({ echoed: params, text: 'hello' }));

    await expect(host.request('getSelection', { retry: 1 })).resolves.toEqual({
      echoed: { retry: 1 },
      text: 'hello',
    });
  });

  it('routes requests webview → host and back', async () => {
    const { host, client } = createPair();
    host.onRequest('save', (params) => ({ ok: true, got: params }));

    await expect(client.request('save', { content: 'abc' })).resolves.toEqual({
      ok: true,
      got: { content: 'abc' },
    });
  });

  it('delivers one-way events in both directions', async () => {
    const { host, client } = createPair();
    const hostSaw: unknown[] = [];
    const clientSaw: unknown[] = [];
    host.onEvent('dirty', (payload) => hostSaw.push(payload));
    client.onEvent('theme', (payload) => clientSaw.push(payload));

    host.emit('theme', { kind: 'dark' });
    client.emit('dirty', { isDirty: true });
    await flush();

    expect(hostSaw).toEqual([{ isDirty: true }]);
    expect(clientSaw).toEqual([{ kind: 'dark' }]);
  });

  it('rejects with a revived error carrying the peer handler failure', async () => {
    const { host, client } = createPair();
    client.onRequest('explode', () => {
      const error = new TypeError('bad payload');
      throw error;
    });

    const failure = await host.request('explode', undefined).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).name).toBe('TypeError');
    expect((failure as Error).message).toBe('bad payload');
  });

  it('rejects an unknown method', async () => {
    const { host } = createPair();
    await expect(host.request('nobodyHome', undefined)).rejects.toThrow(
      'Unknown method: nobodyHome'
    );
  });

  it('aborts the peer handler when the requester cancels', async () => {
    const { host, client } = createPair();
    const aborted = vi.fn();
    let release: () => void = () => undefined;
    client.onRequest('slow', (_params, ctx) => {
      ctx.signal.addEventListener('abort', aborted);
      return new Promise((resolve) => {
        release = () => resolve('late');
      });
    });

    const controller = new AbortController();
    const pending = host.request('slow', undefined, { signal: controller.signal });
    await flush();

    controller.abort(new Error('user cancelled'));
    await expect(pending).rejects.toThrow('user cancelled');
    await flush();
    expect(aborted).toHaveBeenCalledOnce();

    // The late resolution goes nowhere: the id was already cancelled.
    release();
    await flush();
  });

  it('rejects on timeout', async () => {
    const { host, client } = createPair();
    client.onRequest('slow', () => new Promise(() => undefined));
    await expect(host.request('slow', undefined, { timeoutMs: 5 })).rejects.toThrow();
  });

  describe('timeoutMs values a platform timer signal refuses or cuts short', () => {
    /** A pair whose two ends both answer after a short real delay. */
    const answering = (): ReturnType<typeof createPair> => {
      const pair = createPair();
      const later = (): Promise<string> =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve('late');
          }, 20);
        });
      pair.client.onRequest('slow', later);
      pair.host.onRequest('slow', later);
      return pair;
    };

    it.each([
      ['Infinity, meaning no time limit', Infinity],
      ['a value past what a platform timer honours', 2 ** 31],
      ['a fractional number of milliseconds', 5000.5],
    ])('waits for the answer with %s', async (_label, timeoutMs) => {
      const { host, client } = answering();

      await expect(host.request('slow', undefined, { timeoutMs })).resolves.toBe('late');
      await expect(client.request('slow', undefined, { timeoutMs })).resolves.toBe('late');
    });

    it('still times out with a fractional budget', async () => {
      const { host, client } = createPair();
      client.onRequest('never', () => new Promise(() => undefined));

      await expect(host.request('never', undefined, { timeoutMs: 4.5 })).rejects.toThrow();
    });

    it.each([
      ['a negative number', -1],
      ['NaN', Number.NaN],
    ])('rejects, rather than throws, for %s', async (_label, timeoutMs) => {
      const { host, client } = answering();

      // The signature promises a promise: a caller's `.catch` has to see this.
      const fromHost = host.request('slow', undefined, { timeoutMs });
      const fromClient = client.request('slow', undefined, { timeoutMs });

      await expect(fromHost).rejects.toBeInstanceOf(RangeError);
      await expect(fromClient).rejects.toBeInstanceOf(RangeError);
    });
  });

  describe('a request whose message never lands', () => {
    it('rejects the pending request when postMessage reports non-delivery', async () => {
      const { host, stopDelivering } = createPair();
      stopDelivering();
      await expect(host.request('anything', undefined)).rejects.toThrow(/not delivered/);
    });

    it('rejects the pending request when postMessage rejects', async () => {
      const failing: WebviewLike = {
        postMessage: () => Promise.reject(new Error('channel torn down')),
        onDidReceiveMessage: () => ({ dispose: () => undefined }),
      };
      const rpc = createWebviewRpc(failing);
      await expect(rpc.request('anything', undefined)).rejects.toThrow('channel torn down');
    });

    /**
     * The riskiest of the three, because it does not look asynchronous. The
     * call is evaluated as an argument to `Promise.resolve`, so a throw escapes
     * `request()` synchronously — the caller gets an exception where the
     * signature promises a promise, and the entry that was already put into
     * `pending` has nobody left to settle it, for as long as the panel lives.
     */
    it('rejects the pending request when postMessage throws synchronously', async () => {
      const throwing: WebviewLike = {
        postMessage: () => {
          throw new Error('webview is disposed');
        },
        onDidReceiveMessage: () => ({ dispose: () => undefined }),
      };
      const rpc = createWebviewRpc(throwing);

      // A rejected promise, not a thrown error.
      const pending = rpc.request('anything', undefined);
      await expect(pending).rejects.toThrow('webview is disposed');

      // And nothing is stranded: disposing afterwards has no pending entry left
      // to reject, so a second request behaves like the first.
      rpc.dispose();
      await expect(rpc.request('anything', undefined)).rejects.toThrow(/disposed/);
    });

    it('dispose rejects every pending request on both endpoints', async () => {
      const { host, client } = createPair();
      client.onRequest('never', () => new Promise(() => undefined));
      host.onRequest('never', () => new Promise(() => undefined));

      const hostPending = host.request('never', undefined);
      const clientPending = client.request('never', undefined);
      await flush();

      host.dispose();
      client.dispose();
      await expect(hostPending).rejects.toThrow(/disposed/);
      await expect(clientPending).rejects.toThrow(/disposed/);

      // Disposing twice is safe, and requesting afterwards rejects.
      host.dispose();
      await expect(host.request('never', undefined)).rejects.toThrow(/disposed/);
    });

    it('rejects a browser request when its transport throws and can then be disposed', async () => {
      const loop = createLoopback();
      const failure = new Error('message could not be cloned');
      const client = createWebviewRpcClient({
        target: loop.clientTarget,
        vscodeApi: {
          postMessage: () => {
            throw failure;
          },
        },
      });
      await expect(client.request('save', undefined)).rejects.toBe(failure);
      client.dispose();
      await flush();
    });

    it('ignores a late or duplicate response', async () => {
      const { host, client, injectToHost } = createPair();
      client.onRequest('once', () => 'first');

      const result = await host.request('once', undefined);
      expect(result).toBe('first');

      // Duplicate response for the settled id: dropped, no throw.
      injectToHost({ k: 'res', id: '0', ok: true, result: 'second' });
      // A response for an id that never existed: also dropped.
      injectToHost({ k: 'res', id: '999', ok: false, error: { name: 'E', message: 'x' } });
    });

    it('keeps replies to a previous page out of requests from the reloaded page', async () => {
      const { host, client, clientApi, clientTarget } = createPair();
      const complete = new Map<unknown, (result: string) => void>();
      host.onRequest(
        'preview',
        (page) => new Promise<string>((resolve) => complete.set(page, resolve))
      );
      const oldRequest = client.request('preview', 'first');
      await flush();
      client.dispose();
      await expect(oldRequest).rejects.toThrow(/disposed/);

      const reloaded = createWebviewRpcClient({ vscodeApi: clientApi, target: clientTarget });
      const newRequest = reloaded.request('preview', 'second');
      await flush();
      complete.get('first')?.('stale');
      await flush();
      complete.get('second')?.('current');
      await expect(newRequest).resolves.toBe('current');
      reloaded.dispose();
      host.dispose();
    });

    /**
     * Registering a method twice replaces the handler, and disposing the
     * registration you just replaced is the obvious next thing to do. If the
     * disposer removed the entry regardless of who owns it, that tidy-up would
     * silently unregister the replacement — and the method would answer
     * "Unknown method" from then on.
     */
    it('disposing a replaced request handler leaves the replacement in place', async () => {
      const { host, client } = createPair();

      // Both endpoints, because they are two implementations of one contract
      // and this is precisely the kind of detail that gets fixed on one side.
      const supersededOnClient = client.onRequest('save', () => 'old');
      client.onRequest('save', () => 'new');
      supersededOnClient.dispose();

      const supersededOnHost = host.onRequest('load', () => 'old');
      host.onRequest('load', () => 'new');
      supersededOnHost.dispose();

      await expect(host.request('save', undefined)).resolves.toBe('new');
      await expect(client.request('load', undefined)).resolves.toBe('new');
    });

    it('disposing one event handler leaves the others attached', async () => {
      const { host, client } = createPair();
      const first = vi.fn();
      const second = vi.fn();
      const subscription = host.onEvent('tick', first);
      host.onEvent('tick', second);

      subscription.dispose();
      client.emit('tick', 1);
      await flush();

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledWith(1);
    });
  });

  // Injected rather than emitted, so that what a delivery throws reaches the
  // test: on the wire it goes to the platform, which logs it.
  describe.each(['host', 'client'] as const)(
    'one event with several handlers on the %s',
    (side) => {
      function createReceiver() {
        const pair = createPair();
        const inject = side === 'host' ? pair.injectToHost : pair.injectToClient;
        return {
          on: (handler: (payload: unknown) => void) =>
            side === 'host'
              ? pair.host.onEvent('tick', handler)
              : pair.client.onEvent('tick', handler),
          deliver: () => {
            inject({ k: 'ev', event: 'tick', payload: 1 });
          },
        };
      }

      it('reaches the handlers after one that throws, and then reports the failure', () => {
        const { on, deliver } = createReceiver();
        const failure = new Error('first handler failed');
        const second = vi.fn();
        on(() => {
          throw failure;
        });
        on(second);

        expect(deliver).toThrow(failure);
        expect(second).toHaveBeenCalledExactlyOnceWith(1);
      });

      it('reports every failure when several handlers throw', () => {
        const { on, deliver } = createReceiver();
        const failures = [new Error('disk full'), new Error('no such row')];
        for (const failure of failures) {
          on(() => {
            throw failure;
          });
        }

        expect(deliver).toThrow(
          expect.objectContaining({
            name: 'AggregateError',
            message: 'Handlers of the event "tick" threw: disk full; no such row',
            errors: failures,
          })
        );
      });

      it('does not call a handler that an earlier one disposed', () => {
        const { on, deliver } = createReceiver();
        const second = vi.fn();
        on(() => {
          subscription.dispose();
        });
        const subscription = on(second);

        deliver();

        expect(second).not.toHaveBeenCalled();
      });

      it('calls a handler that subscribes again once per event', () => {
        const { on, deliver } = createReceiver();
        let calls = 0;
        const handler = (): void => {
          calls += 1;
          // The bound keeps a delivery that never ends from hanging the suite.
          if (calls < 5) {
            subscription.dispose();
            subscription = on(handler);
          }
        };
        let subscription = on(handler);

        deliver();
        expect(calls).toBe(1);
        deliver();
        expect(calls).toBe(2);
      });
    }
  );

  it('ignores non-envelope messages without breaking the channel', async () => {
    const { host, client, injectToHost } = createPair();
    client.onRequest('getSelection', () => ({ echoed: {}, text: 'still here' }));

    // A webview shares its message channel with anything else on the page, so
    // traffic that is not ours arrives routinely and must not be treated as a
    // malformed envelope.
    injectToHost('a bare string');
    injectToHost({ some: 'object' });
    injectToHost(null);

    // The assertion that matters is not "nothing threw" — it is that the
    // channel still works afterwards. Swallowing the noise but leaving the RPC
    // state corrupted would look identical to a test that only checks for a
    // throw.
    await expect(host.request('getSelection', { retry: 0 })).resolves.toEqual({
      echoed: {},
      text: 'still here',
    });
    host.dispose();
  });

  describe('malformed envelopes from the untrusted side', () => {
    // A webview is an untrusted boundary: anything on the page can postMessage.
    // Malformed control data must be ignored before correlation maps change;
    // otherwise a request can be removed without ever being settled.
    const malformed: readonly (readonly [string, unknown])[] = [
      ['res without error', { k: 'res', id: '0', ok: false }],
      ['res with a non-object error', { k: 'res', id: '0', ok: false, error: 'boom' }],
      ['res with an error missing message', { k: 'res', id: '0', ok: false, error: { name: 'E' } }],
      ['res with a non-boolean ok', { k: 'res', id: '0', ok: 'yes' }],
      ['res without an id', { k: 'res', ok: true, result: 1 }],
      ['req without a method', { k: 'req', id: '9' }],
      ['req with a non-string id', { k: 'req', id: 9, method: 'x' }],
      ['ev without an event name', { k: 'ev', payload: 1 }],
      ['cancel without an id', { k: 'cancel' }],
      ['an unknown kind', { k: 'nonsense', id: '0' }],
    ];

    for (const [name, message] of malformed) {
      it(`ignores ${name} without throwing or dropping the request`, async () => {
        const { host, injectToHost } = createPair();
        let state = 'pending';
        const request = host.request('anything', undefined).then(
          () => (state = 'resolved'),
          () => (state = 'rejected')
        );

        expect(() => injectToHost(message)).not.toThrow();
        expect(state).toBe('pending');

        // The request is still tracked, so disposing settles it — the failure
        // mode being pinned here is a request that can never settle at all.
        host.dispose();
        await request;
        expect(state).toBe('rejected');
      });
    }

    it('still delivers a well-formed error response', async () => {
      const { host, client } = createPair();
      client.onRequest('explode', () => {
        throw new RangeError('out of range');
      });

      const failure = await host.request('explode', undefined).catch((error: unknown) => error);
      expect((failure as Error).name).toBe('RangeError');
      expect((failure as Error).message).toBe('out of range');
    });
  });

  describe('a handler result that cannot be sent', () => {
    /** A host endpoint that records what reached the wire. */
    const createRecording = (send: (message: unknown) => unknown) => {
      const sent: unknown[] = [];
      let deliver: ((message: unknown) => void) | undefined;
      const webview: WebviewLike = {
        postMessage: (message) =>
          new Promise<boolean>((resolve) => {
            sent.push(send(message));
            resolve(true);
          }),
        onDidReceiveMessage: (listener) => {
          deliver = listener;
          return { dispose: () => undefined };
        },
      };
      return { rpc: createWebviewRpc(webview), sent, receive: (m: unknown) => deliver?.(m) };
    };
    const circular = (): unknown => {
      const value: { self?: unknown } = {};
      value.self = value;
      return value;
    };

    // VS Code serialises a message with JSON.stringify inside an asynchronous
    // postMessage, so a result that cannot be serialised rejects the post. The
    // peer is still waiting for an answer to this request id.
    it('answers with an error when the post rejects', async () => {
      const { rpc, sent, receive } = createRecording(
        (message) => JSON.parse(JSON.stringify(message)) as unknown
      );
      rpc.onRequest('loop', circular);

      receive({ k: 'req', id: '7', method: 'loop', params: undefined });
      await flush();
      await flush();

      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ k: 'res', id: '7', ok: false });
      expect((sent[0] as { error: { message: string } }).error.message).toMatch(/circular/i);
      rpc.dispose();
    });

    it('answers with an error when the post throws synchronously', async () => {
      const sent: unknown[] = [];
      let deliver: ((message: unknown) => void) | undefined;
      const rpc = createWebviewRpc({
        postMessage: (message) => {
          sent.push(JSON.parse(JSON.stringify(message)) as unknown);
          return Promise.resolve(true);
        },
        onDidReceiveMessage: (listener) => {
          deliver = listener;
          return { dispose: () => undefined };
        },
      });
      rpc.onRequest('loop', circular);

      deliver?.({ k: 'req', id: '8', method: 'loop', params: undefined });
      await flush();
      await flush();

      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ k: 'res', id: '8', ok: false });
      rpc.dispose();
    });

    it('still sends a result that can be serialised', async () => {
      const { rpc, sent, receive } = createRecording(
        (message) => JSON.parse(JSON.stringify(message)) as unknown
      );
      rpc.onRequest('fine', () => ({ value: 1 }));

      receive({ k: 'req', id: '9', method: 'fine', params: undefined });
      await flush();

      expect(sent).toEqual([{ k: 'res', id: '9', ok: true, result: { value: 1 } }]);
      rpc.dispose();
    });
  });

  it('does not leak a rejection when a fire-and-forget post fails', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      let deliver: ((message: unknown) => void) | undefined;
      const failing: WebviewLike = {
        postMessage: () => Promise.reject(new Error('webview is gone')),
        onDidReceiveMessage: (listener) => {
          deliver = listener;
          return { dispose: () => undefined };
        },
      };
      const rpc = createWebviewRpc(failing);

      // Events, unknown-method responses and handler responses are all sent
      // with no caller to reject to.
      rpc.emit('tick', 1);
      deliver?.({ k: 'req', id: '1', method: 'nobody-handles-this', params: undefined });
      rpc.onRequest('handled', () => 'value');
      deliver?.({ k: 'req', id: '2', method: 'handled', params: undefined });

      await flush();
      await flush();
      expect(unhandled).toEqual([]);
      rpc.dispose();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('requires a vscode api and a message target on the client', () => {
    expect(() =>
      createWebviewRpcClient({
        target: { addEventListener: () => 0, removeEventListener: () => 0 },
      })
    ).toThrow(/no VS Code webview API/);
  });
});
