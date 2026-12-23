/**
 * Shared contract for the views of a WebviewCapability, over the fake and the
 * VS Code adapter: what a view is asked for with, what it says about itself
 * while its content is there, and what is left of it afterwards.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  ViewBadge,
  ViewShowOptions,
  WebviewViewHandle,
  WebviewViewResolution,
  WebviewViewSurface,
} from '../../../src/foundation/platform/ports.js';

/**
 * A stand-in for the part of VS Code that owns a webview view.
 *
 * Written out rather than shared with the fake, so that one wrong idea cannot
 * satisfy both sides. It keeps to what a view does in VS Code 1.146: each
 * content comes with a new view object, on which whatever is assigned throws
 * once the content has gone, while `visible` goes on answering with what it
 * last was.
 */
const vscodeMock = vi.hoisted(() => {
  type Badge = { readonly value: number; readonly tooltip: string } | undefined;

  class View {
    readonly #gone = new Set<() => void>();
    readonly #changed = new Set<() => void>();
    readonly #cancelled = new Set<() => void>();
    readonly webview = { cspSource: 'csp', options: {} };
    #open = true;
    #visible = true;
    #title: string | undefined;
    #description: string | undefined;
    #badge: Badge;

    #assertOpen(): void {
      if (!this.#open) {
        throw new Error('Webview is disposed');
      }
    }
    get title(): string | undefined {
      this.#assertOpen();
      return this.#title;
    }
    set title(value: string | undefined) {
      this.#assertOpen();
      this.#title = value;
    }
    get description(): string | undefined {
      this.#assertOpen();
      return this.#description;
    }
    set description(value: string | undefined) {
      this.#assertOpen();
      this.#description = value;
    }
    get badge(): Badge {
      this.#assertOpen();
      return this.#badge;
    }
    set badge(value: Badge) {
      this.#assertOpen();
      this.#badge = value;
    }
    get visible(): boolean {
      return this.#visible;
    }
    onDidChangeVisibility = (listener: () => void): { dispose(): void } => {
      this.#changed.add(listener);
      return { dispose: () => void this.#changed.delete(listener) };
    };
    onDidDispose = (listener: () => void): { dispose(): void } => {
      this.#gone.add(listener);
      return { dispose: () => void this.#gone.delete(listener) };
    };
    /** What the view says, readable whether or not its content is there. */
    get says(): { title: string | undefined; description: string | undefined; badge: Badge } {
      return { title: this.#title, description: this.#description, badge: this.#badge };
    }
    get token(): object {
      const isCancelled = (): boolean => !this.#open;
      return {
        get isCancellationRequested(): boolean {
          return isCancelled();
        },
        onCancellationRequested: (listener: () => void) => {
          this.#cancelled.add(listener);
          return { dispose: () => void this.#cancelled.delete(listener) };
        },
      };
    }
    setVisible(visible: boolean): void {
      if (this.#open && visible !== this.#visible) {
        this.#visible = visible;
        for (const listener of [...this.#changed]) {
          listener();
        }
      }
    }
    end(): void {
      this.#open = false;
      for (const listener of [...this.#cancelled, ...this.#gone]) {
        listener();
      }
    }
  }

  interface Provider {
    resolveWebviewView(view: View, context: { state: unknown }, token: object): Promise<void>;
  }
  const state = {
    providers: new Map<string, Provider>(),
    views: [] as View[],
    commands: [] as unknown[][],
  };
  return {
    View,
    state,
    module: {
      Uri: { joinPath: (base: { path: string }, ...parts: string[]) => [base.path, ...parts] },
      commands: {
        executeCommand: (...call: unknown[]) => {
          state.commands.push(call);
          return Promise.resolve();
        },
      },
      window: {
        registerWebviewViewProvider(id: string, provider: Provider): { dispose(): void } {
          state.providers.set(id, provider);
          return { dispose: () => void state.providers.delete(id) };
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeWebviewCapability } =
  await import('../../../src/vscode/capabilities/webview.js');
const { createFakeWebviews } = await import('../../../src/testing/fakes/fake-webview.js');

/** One content that was asked for. */
interface Asked {
  readonly surface: WebviewViewSurface;
  readonly resolution: WebviewViewResolution;
}

/** The user's side of one implementation, and what its view shows. */
interface Harness {
  readonly handle: WebviewViewHandle;
  readonly asked: readonly Asked[];
  /** Whether VS Code still has someone to ask. */
  readonly registered: () => boolean;
  readonly open: (state?: unknown) => Promise<void>;
  readonly setVisible: (visible: boolean) => void;
  readonly takeAway: () => void;
  readonly says: () => {
    readonly title: string | undefined;
    readonly description: string | undefined;
    readonly badge: ViewBadge | undefined;
  };
  readonly shown: () => readonly ViewShowOptions[];
}

const VIEW = 'sample.sidebar';

function describeView(name: string, create: () => Harness): void {
  describe(name, () => {
    /** A view the user has opened. */
    const opened = async (): Promise<Harness & Asked> => {
      const harness = create();
      await harness.open();
      const first = harness.asked[0];
      if (first === undefined) {
        throw new Error('no content was asked for');
      }
      return { ...harness, ...first };
    };

    it('asks for the content with what an earlier one saved', async () => {
      const harness = create();
      expect(harness.asked).toHaveLength(0);

      await harness.open({ filter: 'open' });
      harness.takeAway();
      await harness.open();

      expect(harness.asked.map(({ resolution }) => resolution.state)).toEqual([
        { filter: 'open' },
        undefined,
      ]);
      expect(harness.asked[0]?.surface).not.toBe(harness.asked[1]?.surface);
    });

    it('says when the content it asked for is no longer needed', async () => {
      const { resolution, takeAway } = await opened();
      const listener = vi.fn();
      resolution.token.onCancellationRequested(listener);
      expect(resolution.token.isCancellationRequested).toBe(false);

      takeAway();

      expect(resolution.token.isCancellationRequested).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('is on screen when its content is asked for, and tells when that changes', async () => {
      const { surface, setVisible } = await opened();
      const seen: boolean[] = [];
      surface.onDidChangeVisibility((visible) => seen.push(visible));
      expect(surface.visible).toBe(true);

      setVisible(false);
      setVisible(false);
      expect(surface.visible).toBe(false);
      setVisible(true);

      expect(seen).toEqual([false, true]);
    });

    it('stops telling whoever unsubscribed', async () => {
      const { surface, setVisible } = await opened();
      const listener = vi.fn();
      const subscription = surface.onDidChangeVisibility(listener);

      subscription.dispose();
      setVisible(false);

      expect(listener).not.toHaveBeenCalled();
    });

    it('says what it is told, and leaves what it is not told alone', async () => {
      const { surface, says } = await opened();
      const badge = { value: 3, tooltip: '3 tasks' };

      surface.patch({ title: 'Tasks', description: 'open', badge });
      surface.patch({ title: undefined, description: undefined, badge: undefined });

      expect(says()).toEqual({ title: 'Tasks', description: 'open', badge });
    });

    it('takes a field back for null', async () => {
      const { surface, says } = await opened();
      surface.patch({ title: 'Tasks', description: 'open', badge: { value: 3, tooltip: '3' } });

      surface.patch({ title: null, description: null, badge: null });

      expect(says()).toEqual({ title: undefined, description: undefined, badge: undefined });
    });

    it('is off screen once its content has gone, and ignores what it is told', async () => {
      const { surface, says, takeAway } = await opened();
      const listener = vi.fn();
      surface.onDidDispose(listener);

      takeAway();

      expect(listener).toHaveBeenCalledTimes(1);
      expect(surface.visible).toBe(false);
      surface.patch({ title: 'Late', badge: { value: 1, tooltip: 'late' } });
      expect(says()).toEqual({ title: undefined, description: undefined, badge: undefined });
      expect(() => surface.onDidChangeVisibility(listener).dispose()).not.toThrow();
    });

    it('is opened through its registration, before and after the user has', async () => {
      const harness = create();

      await harness.handle.show();
      await harness.open();
      await harness.handle.show({ preserveFocus: true });

      expect(harness.shown()).toEqual([{ preserveFocus: false }, { preserveFocus: true }]);
    });

    it('asks for nothing more once it is unregistered', () => {
      const harness = create();
      expect(harness.registered()).toBe(true);

      harness.handle.dispose();

      expect(harness.registered()).toBe(false);
    });
  });
}

beforeEach(() => {
  vscodeMock.state.providers.clear();
  vscodeMock.state.views.length = 0;
  vscodeMock.state.commands.length = 0;
});

describeView('FakeWebviews', () => {
  const webviews = createFakeWebviews();
  const asked: Asked[] = [];
  const handle = webviews.registerViewProvider(
    VIEW,
    (surface, resolution) => {
      asked.push({ surface, resolution });
    },
    {}
  );
  const view = webviews.views[0];
  if (view === undefined) {
    throw new Error('no view was recorded');
  }
  return {
    handle,
    asked,
    registered: () => view.registered,
    open: (state) => view._reveal(state),
    setVisible: (visible) => {
      view._setVisible(visible);
    },
    takeAway: () => {
      view._hide();
    },
    says: () => ({ title: view.title, description: view.description, badge: view.badge }),
    shown: () => view.shown.map(({ preserveFocus = false }) => ({ preserveFocus })),
  };
});

describeView('VS Code adapter', () => {
  const { state, View } = vscodeMock;
  const asked: Asked[] = [];
  const handle = createVSCodeWebviewCapability({ path: '/ext' } as never).registerViewProvider(
    VIEW,
    (surface, resolution) => {
      asked.push({ surface, resolution });
    },
    {}
  );
  return {
    handle,
    asked,
    registered: () => state.providers.has(VIEW),
    open: async (saved) => {
      const view = new View();
      state.views.push(view);
      await state.providers.get(VIEW)?.resolveWebviewView(view, { state: saved }, view.token);
    },
    setVisible: (visible) => {
      state.views.at(-1)?.setVisible(visible);
    },
    takeAway: () => {
      state.views.at(-1)?.end();
    },
    says: () =>
      state.views.at(-1)?.says ?? { title: undefined, description: undefined, badge: undefined },
    shown: () =>
      state.commands.map(([command, options]) => {
        expect(command).toBe(`${VIEW}.focus`);
        return options as ViewShowOptions;
      }),
  };
});
