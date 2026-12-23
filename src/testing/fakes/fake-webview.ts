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
  CancellationTokenLike,
  PlatformRegistration,
  ViewBadge,
  ViewFields,
  ViewShowOptions,
  WebviewCapability,
  WebviewContentOptions,
  WebviewPanelIcon,
  WebviewPanelRequest,
  WebviewPanelSurface,
  WebviewPanelViewState,
  WebviewSurface,
  WebviewViewHandle,
  WebviewViewRequest,
  WebviewViewResolution,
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
  /** The title the view was given, or `undefined` for the name in `package.json`. */
  readonly title: string | undefined;
  /** The dimmed text after the title now. */
  readonly description: string | undefined;
  /** The number on the view's icon now. */
  readonly badge: ViewBadge | undefined;
  /** Whether an incarnation is currently on screen. */
  readonly visible: boolean;
  /** How many times the provider has been asked to fill the view in. */
  readonly resolveCount: number;
  /** Every `show`, in order. The view is not opened by it here: call `_reveal`. */
  readonly shown: readonly ViewShowOptions[];
  /**
   * Simulates the user revealing the view, which is when VS Code asks the
   * provider to fill it in. Resolves once the provider has. `state` is what the
   * content had saved with `setState`. A view that still has its content is not
   * filled in again.
   */
  _reveal(state?: unknown): Promise<void>;
  /**
   * Simulates the user taking the view away, which destroys the current
   * incarnation — the next `_reveal()` resolves a fresh one, as VS Code does.
   */
  _hide(): void;
  /**
   * Simulates the view leaving the screen and coming back with the content it
   * had, as when the user turns to another view container. Ignored while the
   * view has no content.
   */
  _setVisible(visible: boolean): void;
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
  const views: FakeWebviewView[] = [];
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
      resolveView: (
        surface: WebviewViewSurface,
        resolution: WebviewViewResolution
      ) => void | Promise<void>,
      options: WebviewViewRequest
    ): WebviewViewHandle {
      const posted: unknown[] = [];
      const shown: ViewShowOptions[] = [];
      // One incarnation at a time, as VS Code does it: revealing a view that was
      // taken away builds a new webview rather than waking the old one. Reusing
      // a single surface here would let a host leak — an undisposed channel per
      // reveal — pass every test, which is exactly the class of fake that agrees
      // with the code by construction.
      let current:
        | { dispose(): void; receive(message: unknown): void; setVisible(visible: boolean): void }
        | undefined;

      const entry: { -readonly [K in keyof FakeWebviewView]: FakeWebviewView[K] } = {
        id: viewId,
        options,
        html: '',
        posted,
        registered: true,
        title: undefined,
        description: undefined,
        badge: undefined,
        visible: false,
        resolveCount: 0,
        shown,
        _reveal: async (state?: unknown): Promise<void> => {
          if (current !== undefined) {
            current.setVisible(true);
            return;
          }
          entry.resolveCount += 1;
          entry.visible = true;
          const visibility = createEmitter<boolean>();
          const cancelled = createEmitter<void>();
          const closed = createEmitter<void>();
          let live = true;
          const { surface, receive } = makeSurface(
            (html) => {
              entry.html = html;
            },
            posted,
            () => live
          );
          const token: CancellationTokenLike = {
            get isCancellationRequested(): boolean {
              return !live;
            },
            onCancellationRequested: (listener) => cancelled.event(() => listener()),
          };
          current = {
            dispose: () => {
              live = false;
              cancelled.fire();
              closed.fire();
              for (const emitter of [visibility, cancelled, closed]) {
                emitter.dispose();
              }
            },
            receive,
            setVisible: (visible) => {
              if (visible !== entry.visible) {
                entry.visible = visible;
                visibility.fire(visible);
              }
            },
          };
          await resolveView(
            {
              ...surface,
              get visible(): boolean {
                return live && entry.visible;
              },
              patch(fields: ViewFields): void {
                if (!live) {
                  return;
                }
                for (const name of ['title', 'description', 'badge'] as const) {
                  if (fields[name] !== undefined) {
                    Object.assign(entry, { [name]: fields[name] ?? undefined });
                  }
                }
              },
              onDidChangeVisibility: (listener) => visibility.event(listener),
              onDidDispose: (listener) => closed.event(() => listener()),
            },
            { state, token }
          );
        },
        _hide: () => {
          const incarnation = current;
          current = undefined;
          entry.visible = false;
          incarnation?.dispose();
          // The next one starts with the name in `package.json` and nothing else.
          entry.title = undefined;
          entry.description = undefined;
          entry.badge = undefined;
        },
        _setVisible: (visible: boolean) => {
          current?.setVisible(visible);
        },
        _receive: (message: unknown) => {
          current?.receive(message);
        },
      };

      views.push(entry);

      return {
        show(show: ViewShowOptions = {}): Promise<void> {
          shown.push(show);
          return Promise.resolve();
        },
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
