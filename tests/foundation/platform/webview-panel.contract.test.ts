/**
 * Shared contract for the panels of a WebviewCapability, over the fake and the
 * VS Code adapter: what a panel says about itself while it is open, once it is
 * closed, and when it was brought back. Content, messages and what a restorer is
 * handed with the panel are covered by the adapter's own suite and by the fake's
 * fidelity suite.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  WebviewCapability,
  WebviewPanelRequest,
  WebviewPanelSurface,
  WebviewPanelViewState,
} from '../../../src/foundation/platform/ports.js';

/**
 * A stand-in for `vscode.window.createWebviewPanel`.
 *
 * Written out rather than shared with the fake, so that one wrong idea cannot
 * satisfy both sides. It keeps to what a panel does in VS Code 1.146: every
 * member but the events throws once the panel is closed, a column named by a
 * negative number reads as `undefined` until the workbench has placed the
 * panel, and the state event fires only when something in the state changed. The
 * column of a panel that is brought back is counted from 0 at first.
 */
const vscodeMock = vi.hoisted(() => {
  class Uri {
    readonly path: string;
    constructor(path: string) {
      this.path = path;
    }
    static joinPath(base: Uri, ...parts: string[]): Uri {
      return new Uri([base.path, ...parts].join('/'));
    }
  }
  class ThemeIcon {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
  }

  class Panel {
    readonly #disposed = new Set<() => void>();
    readonly #changed = new Set<() => void>();
    readonly #webview = { cspSource: 'csp', options: {} };
    #open = true;
    #state = { active: true, visible: true, viewColumn: 1 };
    #title: string;
    #iconPath: unknown;
    readonly reveals: unknown[][] = [];

    constructor(title: string, viewColumn: number) {
      this.#title = title;
      this.#state = { ...this.#state, viewColumn };
    }
    #live<T>(value: T): T {
      if (!this.#open) {
        throw new Error('Webview is disposed');
      }
      return value;
    }
    get webview(): object {
      return this.#live(this.#webview);
    }
    get title(): string {
      return this.#live(this.#title);
    }
    set title(value: string) {
      this.#live(undefined);
      this.#title = value;
    }
    get iconPath(): unknown {
      return this.#live(this.#iconPath);
    }
    set iconPath(value: unknown) {
      this.#live(undefined);
      this.#iconPath = value;
    }
    get active(): boolean {
      return this.#live(this.#state.active);
    }
    get visible(): boolean {
      return this.#live(this.#state.visible);
    }
    get viewColumn(): number | undefined {
      const column = this.#live(this.#state.viewColumn);
      return column < 0 ? undefined : column;
    }
    reveal(...call: unknown[]): void {
      this.#live(undefined);
      this.reveals.push(call);
    }
    onDidDispose = (listener: () => void): { dispose(): void } => {
      this.#disposed.add(listener);
      return { dispose: () => void this.#disposed.delete(listener) };
    };
    onDidChangeViewState = (listener: () => void): { dispose(): void } => {
      this.#changed.add(listener);
      return { dispose: () => void this.#changed.delete(listener) };
    };
    dispose(): void {
      if (this.#open) {
        this.#open = false;
        for (const listener of [...this.#disposed]) {
          listener();
        }
      }
    }
    /** What the tab says, readable whether or not the panel is open. */
    get tab(): { readonly title: string; readonly iconPath: unknown } {
      return { title: this.#title, iconPath: this.#iconPath };
    }
    /** The workbench reporting where the panel is. */
    place(next: { active: boolean; visible: boolean; viewColumn: number }): void {
      const now = this.#state;
      if (
        this.#open &&
        (now.active !== next.active ||
          now.visible !== next.visible ||
          now.viewColumn !== next.viewColumn)
      ) {
        this.#state = next;
        for (const listener of [...this.#changed]) {
          listener();
        }
      }
    }
  }

  const created: { panel: Panel; showOptions: unknown }[] = [];
  const serializers = new Map<
    string,
    { deserializeWebviewPanel(panel: Panel, state: unknown): Promise<void> }
  >();
  return {
    Uri,
    ThemeIcon,
    created,
    /** The workbench bringing back a panel that was open in the first column. */
    async bringBack(viewType: string): Promise<Panel> {
      const panel = new Panel('Report', 0);
      await serializers.get(viewType)?.deserializeWebviewPanel(panel, undefined);
      return panel;
    },
    module: {
      Uri,
      ThemeIcon,
      ViewColumn: { One: 1 },
      window: {
        createWebviewPanel(
          _viewType: string,
          title: string,
          showOptions: number | { viewColumn: number }
        ): Panel {
          const panel = new Panel(
            title,
            typeof showOptions === 'number' ? showOptions : showOptions.viewColumn
          );
          created.push({ panel, showOptions });
          return panel;
        },
        registerWebviewPanelSerializer(viewType: string, serializer: never) {
          serializers.set(viewType, serializer);
          return { dispose: () => serializers.delete(viewType) };
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeWebviewCapability } =
  await import('../../../src/vscode/capabilities/webview.js');
const { createFakeWebviews } = await import('../../../src/testing/fakes/fake-webview.js');

/** The user's side of one implementation, and what its tab shows. */
interface Harness {
  readonly panel: WebviewPanelSurface;
  /** The icon as the request names it: an id, or two paths in the extension. */
  readonly tab: () => { readonly title: string; readonly icon: unknown };
  readonly revealed: () => readonly { column: number | undefined; preserveFocus: boolean }[];
  readonly place: (state: WebviewPanelViewState & { readonly column: number }) => void;
}

/** Registers a restorer, has a panel brought back, and returns what the restorer was handed. */
async function handedBack(
  webviews: WebviewCapability,
  bringBack: () => Promise<unknown>
): Promise<WebviewPanelSurface> {
  const handed: WebviewPanelSurface[] = [];
  webviews.registerPanelSerializer('sample.report', (surface) => {
    handed.push(surface);
  });
  await bringBack();
  const [panel] = handed;
  if (panel === undefined) {
    throw new Error('no panel was brought back');
  }
  return panel;
}

function describePanel(
  name: string,
  open: (request: WebviewPanelRequest) => Harness,
  restore: () => Promise<Pick<Harness, 'panel' | 'place'>>
): void {
  describe(name, () => {
    const request: WebviewPanelRequest = { viewType: 'sample.report', title: 'Report' };

    it('opens with the title and the icon of the request', () => {
      const plain = open(request);
      const drawn = open({ ...request, icon: { light: 'media/l.svg', dark: 'media/d.svg' } });

      expect(plain.tab()).toEqual({ title: 'Report', icon: undefined });
      expect(drawn.tab().icon).toEqual({ light: 'media/l.svg', dark: 'media/d.svg' });
    });

    it('changes what it is told, and leaves what it is not told alone', () => {
      const { panel, tab } = open(request);

      panel.patch({ title: 'Report (2)', icon: 'error' });
      panel.patch({ title: undefined, icon: undefined });

      expect(tab()).toEqual({ title: 'Report (2)', icon: 'error' });
    });

    it('takes the icon away for null', () => {
      const { panel, tab } = open({ ...request, icon: 'graph' });

      panel.patch({ icon: null });

      expect(tab()).toEqual({ title: 'Report', icon: undefined });
    });

    it('is in front, in the column it was given', () => {
      const { panel } = open({ ...request, column: 2 });

      expect([panel.active, panel.visible, panel.column]).toEqual([true, true, 2]);
    });

    it('knows its column once it has been placed, when it was opened beside another', () => {
      const { panel, place } = open({ ...request, column: -2 });
      expect(panel.column).toBeUndefined();

      place({ active: true, visible: true, column: 3 });

      expect(panel.column).toBe(3);
    });

    it('knows its column once it has been placed, when it was brought back', async () => {
      const { panel, place } = await restore();
      const told: (number | undefined)[] = [];
      panel.onDidChangeViewState(() => told.push(panel.column));
      expect([panel.visible, panel.column]).toEqual([true, undefined]);

      place({ active: true, visible: true, column: 1 });
      place({ active: true, visible: true, column: 2 });

      expect(told).toEqual([1, 2]);
    });

    it('tells where it is whenever that changes', () => {
      const { panel, place } = open(request);
      const seen: WebviewPanelViewState[] = [];
      const visibility: boolean[] = [];
      panel.onDidChangeViewState((state) => seen.push(state));
      panel.onDidChangeVisibility((visible) => visibility.push(visible));

      place({ active: false, visible: true, column: 1 });
      place({ active: false, visible: true, column: 1 });
      place({ active: false, visible: false, column: 1 });
      expect([panel.active, panel.visible]).toEqual([false, false]);
      place({ active: true, visible: true, column: 2 });

      expect(seen).toEqual([
        { active: false, visible: true, column: 1 },
        { active: false, visible: false, column: 1 },
        { active: true, visible: true, column: 2 },
      ]);
      // Losing the focus is not being hidden.
      expect(visibility).toEqual([false, true]);
    });

    it('stops telling whoever unsubscribed', () => {
      const { panel, place } = open(request);
      const listener = vi.fn();
      const subscription = panel.onDidChangeViewState(listener);

      subscription.dispose();
      place({ active: false, visible: false, column: 1 });

      expect(listener).not.toHaveBeenCalled();
    });

    it('comes to the front in the column it is told, with the focus or without', () => {
      const { panel, revealed } = open(request);

      panel.reveal();
      panel.reveal(2, { preserveFocus: true });

      expect(revealed()).toEqual([
        { column: undefined, preserveFocus: false },
        { column: 2, preserveFocus: true },
      ]);
    });

    it('says it is gone once it is closed, and ignores what it is told', () => {
      const { panel, tab } = open(request);
      const listener = vi.fn();

      panel.dispose();

      panel.patch({ title: 'Late', icon: 'error' });
      expect(tab()).toEqual({ title: 'Report', icon: undefined });
      expect([panel.active, panel.visible, panel.column]).toEqual([false, false, undefined]);
      expect(() => panel.onDidChangeVisibility(listener).dispose()).not.toThrow();
      expect(() => panel.onDidChangeViewState(listener).dispose()).not.toThrow();
      expect(() => {
        panel.dispose();
      }).not.toThrow();
    });

    // An extension that catches this to open another panel must go on doing so.
    it('refuses to come to the front once it is closed', () => {
      const { panel } = open(request);

      panel.dispose();

      expect(() => {
        panel.reveal();
      }).toThrow('Webview is disposed');
    });
  });
}

beforeEach(() => {
  vscodeMock.created.length = 0;
});

describePanel(
  'FakeWebviews',
  (request) => {
    const webviews = createFakeWebviews();
    const panel = webviews.createPanel(request);
    const fake = webviews.panels[0];
    if (fake === undefined) {
      throw new Error('no panel was recorded');
    }
    return {
      panel,
      tab: () => ({ title: fake.title, icon: fake.icon }),
      revealed: () =>
        fake.revealed.map(({ column, options }) => ({
          column,
          preserveFocus: options.preserveFocus ?? false,
        })),
      place: (state) => {
        fake._setViewState(state);
      },
    };
  },
  async () => {
    const webviews = createFakeWebviews();
    return {
      panel: await handedBack(webviews, async () => webviews.serializers[0]?._restore(undefined)),
      place: (state) => {
        webviews.panels[0]?._setViewState(state);
      },
    };
  }
);

const EXTENSION = new vscodeMock.Uri('/ext');

function openNative(request: WebviewPanelRequest): Harness & { readonly showOptions: unknown } {
  const panel = createVSCodeWebviewCapability(EXTENSION as never).createPanel(request);
  const created = vscodeMock.created.at(-1);
  if (created === undefined) {
    throw new Error('no panel was created');
  }
  const native = created.panel;
  return {
    panel,
    showOptions: created.showOptions,
    tab: () => {
      const { title, iconPath } = native.tab;
      if (iconPath instanceof vscodeMock.ThemeIcon) {
        return { title, icon: iconPath.id };
      }
      const files = iconPath as { light: { path: string }; dark: { path: string } } | undefined;
      const inExtension = (uri: { path: string }): string => uri.path.replace('/ext/', '');
      return {
        title,
        icon: files && { light: inExtension(files.light), dark: inExtension(files.dark) },
      };
    },
    revealed: () =>
      native.reveals.map(([column, preserveFocus]) => ({
        column: column as number | undefined,
        preserveFocus: preserveFocus === true,
      })),
    place: ({ active, visible, column }) => {
      native.place({ active, visible, viewColumn: column });
    },
  };
}

describePanel('VS Code adapter', openNative, async () => {
  let native: Awaited<ReturnType<typeof vscodeMock.bringBack>> | undefined;
  const panel = await handedBack(
    createVSCodeWebviewCapability(EXTENSION as never),
    async () => (native = await vscodeMock.bringBack('sample.report'))
  );
  return {
    panel,
    place: ({ active, visible, column }) => {
      native?.place({ active, visible, viewColumn: column });
    },
  };
});

/** Adapter-only: what the platform is asked for. */
describe('VS Code adapter, opening a panel', () => {
  const request: WebviewPanelRequest = { viewType: 'sample.report', title: 'Report' };

  it('asks for the focus to stay only when the request says so', () => {
    expect(openNative({ ...request, column: 2 }).showOptions).toBe(2);
    expect(openNative({ ...request, column: 2, preserveFocus: true }).showOptions).toEqual({
      viewColumn: 2,
      preserveFocus: true,
    });
  });
});
