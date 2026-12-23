/**
 * In-memory extension-host side of the webview port.
 *
 * It records HTML, bidirectional messages, provider/serializer registration and
 * panel lifetime. It does not execute HTML/JavaScript, enforce CSP, rewrite
 * browser URLs, isolate origins, persist browser state or reproduce workbench
 * restoration scheduling. Use it to test host logic and RPC; use browser/
 * Extension Host tests for the webview environment itself.
 */
import { createEmitter } from '../../foundation/internal/emitter.js';
import type {
  PlatformRegistration,
  ViewShowOptions,
  WebviewCapability,
  WebviewContentOptions,
  WebviewPanelIcon,
  WebviewPanelRequest,
  WebviewPanelSurface,
  WebviewPanelViewState,
  WebviewSurface,
  WebviewViewRequest,
  WebviewViewSurface,
} from '../../foundation/platform/ports.js';

/** One panel the fake opened. */
export interface FakeWebviewPanel {
  readonly request: WebviewPanelRequest;
  /** The title on the tab now. */
  readonly title: string;
  /** The icon on the tab now, or `undefined` when it has none. */
  readonly icon: WebviewPanelIcon | undefined;
  /** Whether the panel is the active editor. Starts `true`; see {@link FakeWebviewPanel._setViewState}. */
  readonly active: boolean;
  /** Whether the panel is in front in its column. Starts `true`. */
  readonly visible: boolean;
  /**
   * The column the panel is in. Starts as the one asked for, where that is a
   * number, and as `undefined` for a restored panel, as in VS Code.
   */
  readonly column: number | undefined;
  /** Every `reveal`, in order. The panel is not moved by it here. */
  readonly revealed: readonly {
    readonly column: number | undefined;
    readonly options: ViewShowOptions;
  }[];
  /** The HTML currently rendered. */
  readonly html: string;
  /** Every message the extension sent, in order. */
  readonly posted: readonly unknown[];
  /** Whether the panel is still open. */
  readonly disposed: boolean;
  /** Simulates the content posting a message back. */
  _receive(message: unknown): void;
  /** Simulates the user closing the tab. */
  _close(): void;
  /** Simulates the panel being shown or hidden. */
  _setVisible(visible: boolean): void;
  /** Simulates the user moving the panel, or going to or from it. */
  _setViewState(state: Partial<WebviewPanelViewState>): void;
}

/** One view provider the fake registered. */
export interface FakeWebviewView {
  readonly id: string;
  readonly options: WebviewViewRequest;
  readonly html: string;
  readonly posted: readonly unknown[];
  readonly registered: boolean;
  /** Whether an incarnation is currently on screen. */
  readonly visible: boolean;
  /** How many times the provider has been asked to fill the view in. */
  readonly resolveCount: number;
  /**
   * Simulates the user revealing the view, which is when VS Code asks the
   * provider to fill it in. Resolves once the provider has. Revealing a view
   * that is already visible does nothing.
   */
  _reveal(): Promise<void>;
  /**
   * Simulates the user hiding the view, which destroys the current incarnation
   * — the next `_reveal()` resolves a fresh one, as VS Code does.
   */
  _hide(): void;
  /** Simulates the content posting a message back. Ignored while hidden. */
  _receive(message: unknown): void;
}

/** One panel restorer the fake registered. */
export interface FakeWebviewSerializer {
  readonly viewType: string;
  readonly registered: boolean;
  /** What replaces the content options saved with a panel, or `undefined` when they stay. */
  readonly options: WebviewContentOptions | undefined;
  /**
   * Simulates VS Code restoring a panel of this kind after a window reload,
   * with whatever the content had saved. Resolves with the restored panel.
   */
  _restore(state: unknown): Promise<FakeWebviewPanel>;
}

/** In-memory webview capability for tests. */
export interface FakeWebviews extends WebviewCapability {
  /** Every panel opened, in order, including closed ones. */
  readonly panels: readonly FakeWebviewPanel[];
  /** Every view provider registered, in order. */
  readonly views: readonly FakeWebviewView[];
  /** Every panel restorer registered, in order. */
  readonly serializers: readonly FakeWebviewSerializer[];
  /** Adds a file the extension can read as a template. */
  _addFile(path: string, contents: string): void;
}

/**
 * Creates a fake webview capability.
 *
 * Content is not rendered—there is no browser here—but everything the
 * extension side does is observable: the HTML it set, the messages it sent, and
 * whether it cleaned up. Messages travel both ways, so a typed RPC channel can
 * be driven end to end against the extension-host side of the port. This does
 * not validate the browser client's acquisition of the VS Code API.
 *
 * @example
 * ```ts
 * const webviews = createFakeWebviews();
 * webviews._addFile('media/panel.html', '<html>{{title}}</html>');
 * ```
 */
export function createFakeWebviews(): FakeWebviews {
  const panels: FakeWebviewPanel[] = [];
  const views: (FakeWebviewView & { html: string; registered: boolean })[] = [];
  const files = new Map<string, string>();
  const serializers: (FakeWebviewSerializer & { registered: boolean })[] = [];

  /**
   * Builds the shared host-side surface: HTML assignment, messages and URI text.
   *
   * `live` says whether the webview behind it still exists. Once it does not,
   * the surface answers as VS Code's disposed webview does: a posted message
   * is reported as not delivered, HTML is refused with the platform's error,
   * and nothing arrives from the content.
   */
  const makeSurface = (
    onHtml: (html: string) => void,
    posted: unknown[],
    live: () => boolean
    // `this: void` on `receive`: it is destructured out of this object, and the
    // linter is right that a plain method signature would leave the receiver
    // ambiguous at the call site.
  ): { surface: WebviewSurface; receive(this: void, message: unknown): void } => {
    const incoming = createEmitter<unknown>();
    return {
      surface: {
        postMessage(message: unknown): Promise<boolean> {
          if (!live()) {
            return Promise.resolve(false);
          }
          posted.push(message);
          return Promise.resolve(true);
        },
        onDidReceiveMessage: (listener) => incoming.event(listener),
        setHtml: (html) => {
          if (!live()) {
            throw new Error('Webview is disposed');
          }
          onHtml(html);
        },
        cspSource: 'vscode-webview://fake',
        // Shaped like the real thing so a template's rewritten uris are
        // recognisable in an assertion.
        asWebviewUri: (path) => `vscode-webview://fake/${path}`,
      },
      receive: (message) => {
        if (live()) {
          incoming.fire(message);
        }
      },
    };
  };

  const createPanel = (request: WebviewPanelRequest, restored = false): WebviewPanelSurface => {
    {
      const posted: unknown[] = [];
      const revealed: { column: number | undefined; options: ViewShowOptions }[] = [];
      const visibility = createEmitter<boolean>();
      const viewState = createEmitter<WebviewPanelViewState>();
      const closed = createEmitter<void>();

      const entry: { -readonly [K in keyof FakeWebviewPanel]: FakeWebviewPanel[K] } = {
        request,
        title: request.title,
        icon: request.icon,
        // What VS Code says of a panel it has just opened, whoever has the focus.
        active: true,
        visible: true,
        // A negative column stands for "the active one" or "beside it". Which
        // one that was, and where a restored panel is, is known once the
        // workbench has placed the panel.
        column:
          restored || (request.column !== undefined && request.column < 0)
            ? undefined
            : (request.column ?? 1),
        revealed,
        html: '',
        posted,
        disposed: false,
        _receive: (message: unknown) => {
          receive(message);
        },
        _close: () => {
          close();
        },
        _setVisible: (visible: boolean) => {
          entry.visible = visible;
          entry.active = visible;
          visibility.fire(visible);
          viewState.fire({ active: entry.active, visible, column: entry.column });
        },
        _setViewState: (state: Partial<WebviewPanelViewState>) => {
          const before = { active: entry.active, visible: entry.visible, column: entry.column };
          const after = { ...before, ...state };
          if (
            entry.disposed ||
            (after.active === before.active &&
              after.visible === before.visible &&
              after.column === before.column)
          ) {
            return;
          }
          Object.assign(entry, after);
          if (after.visible !== before.visible) {
            visibility.fire(after.visible);
          }
          viewState.fire(after);
        },
      };

      const { surface, receive } = makeSurface(
        (html) => {
          entry.html = html;
        },
        posted,
        () => !entry.disposed
      );

      const close = (): void => {
        if (entry.disposed) {
          return;
        }
        entry.disposed = true;
        closed.fire();
      };

      panels.push(entry);

      return {
        ...surface,
        get active(): boolean {
          return !entry.disposed && entry.active;
        },
        get visible(): boolean {
          return !entry.disposed && entry.visible;
        },
        get column(): number | undefined {
          return entry.disposed ? undefined : entry.column;
        },
        patch(fields): void {
          if (entry.disposed) {
            return;
          }
          entry.title = fields.title ?? entry.title;
          if (fields.icon !== undefined) {
            entry.icon = fields.icon ?? undefined;
          }
        },
        reveal(column, options = {}): void {
          if (entry.disposed) {
            throw new Error('Webview is disposed');
          }
          revealed.push({ column, options });
        },
        onDidChangeVisibility: (listener) => visibility.event(listener),
        onDidChangeViewState: (listener) => viewState.event(listener),
        onDidDispose: (listener) => closed.event(() => listener()),
        dispose: close,
      };
    }
  };

  return {
    createPanel: (request) => createPanel(request),

    registerViewProvider(
      viewId: string,
      resolveView: (surface: WebviewViewSurface) => void | Promise<void>,
      options: WebviewViewRequest
    ): PlatformRegistration {
      const posted: unknown[] = [];
      // One incarnation at a time, as VS Code does it: revealing a hidden view
      // builds a new webview rather than waking the old one. Reusing a single
      // surface here would let a host leak — an undisposed channel per reveal —
      // pass every test, which is exactly the class of fake that agrees with
      // the code by construction.
      let current: { dispose(): void; receive(message: unknown): void } | undefined;

      const entry = {
        id: viewId,
        options,
        html: '',
        posted,
        registered: true,
        get resolveCount(): number {
          return resolveCount;
        },
        get visible(): boolean {
          return current !== undefined;
        },
        _reveal: async (): Promise<void> => {
          if (current !== undefined) {
            return;
          }
          resolveCount += 1;
          const closed = createEmitter<void>();
          let live = true;
          const { surface, receive } = makeSurface(
            (html) => {
              entry.html = html;
            },
            posted,
            () => live
          );
          current = {
            dispose: () => {
              live = false;
              closed.fire();
              closed.dispose();
            },
            receive,
          };
          await resolveView({
            ...surface,
            onDidDispose: (listener) => closed.event(() => listener()),
          });
        },
        _hide: () => {
          const incarnation = current;
          current = undefined;
          incarnation?.dispose();
        },
        _receive: (message: unknown) => {
          current?.receive(message);
        },
      };

      let resolveCount = 0;

      views.push(entry);

      return {
        dispose(): void {
          entry.registered = false;
        },
      };
    },

    registerPanelSerializer(
      viewType: string,
      restore: (surface: WebviewPanelSurface, state: unknown) => void | Promise<void>,
      options?: WebviewContentOptions
    ): PlatformRegistration {
      const entry = {
        viewType,
        registered: true,
        options,
        _restore: async (state: unknown): Promise<FakeWebviewPanel> => {
          // A restored panel is a panel: the same recording surface, so a test
          // can assert on the HTML the restorer set exactly as for a fresh one.
          const surface = createPanel({ viewType, title: viewType }, true);
          // Read before restoring: a restorer may open panels of its own.
          const opened = panels[panels.length - 1];
          await restore(surface, state);
          if (opened === undefined) {
            throw new Error('restoring did not open a panel');
          }
          return opened;
        },
      };
      serializers.push(entry);
      return {
        dispose(): void {
          entry.registered = false;
        },
      };
    },

    readExtensionFile(extensionRelativePath: string): Promise<string> {
      const contents = files.get(extensionRelativePath);
      if (contents === undefined) {
        // The real capability rejects for a missing file, and a template path
        // typo is worth failing loudly rather than rendering an empty panel.
        return Promise.reject(new Error(`No such extension file: ${extensionRelativePath}`));
      }
      return Promise.resolve(contents);
    },

    panels,
    views,
    serializers,

    _addFile(path: string, contents: string): void {
      files.set(path, contents);
    },
  };
}
