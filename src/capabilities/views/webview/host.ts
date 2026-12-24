/**
 * Managed webview content above the platform's panel/view surfaces.
 *
 * Public surface: {@link WebviewService} opens editor-tab panels;
 * {@link ManagedWebview} adds HTML templates, URI rewriting, raw messaging,
 * and typed RPC to any host surface. Module-declared views and panel restorers
 * receive the same managed shape from the application host.
 *
 * Adapter boundary: `WebviewCapability` alone creates panels, reads packaged
 * files, and rewrites extension-relative paths. This module owns the portable
 * template/RPC behavior and contains no `vscode` import.
 *
 * Ownership: the service tracks every panel it opens and closes remaining
 * panels when the container disposes it. A panel's native dispose event closes
 * its RPC channel, including when the user closes the tab. Module-declared
 * view/provider registrations are owned by their module; consumers receive no
 * native handle to dispose.
 *
 * Trust boundary: webview messages and saved restoration state are untrusted
 * runtime input. RPC schemas provide TypeScript agreement only; handlers must
 * validate security-sensitive payloads. Template values are escaped unless a
 * caller explicitly selects `raw:`.
 */
import type {
  PlatformRegistration,
  ViewShowOptions,
  WebviewCapability,
  WebviewPanelFields,
  WebviewPanelRequest,
  WebviewPanelSurface,
  WebviewPanelViewState,
  WebviewSurface,
} from '../../../foundation/platform/ports.js';
import {
  CancellationReason,
  OperationCancelledError,
} from '../../../foundation/operations/cancellation.js';
import type { OperationContext } from '../../../foundation/operations/context.js';
import type { OperationsService } from '../../../foundation/operations/service.js';
import { serviceToken } from '../../../foundation/services/token.js';
import type { ServiceToken } from '../../../foundation/services/token.js';
import { escapeHtml } from './html.js';
import { checkedRpc } from './messages.js';
import type { PageChecks, WebviewProtocol } from './messages.js';
import { createWebviewRpc } from './rpc.js';
import type { WebviewRpc, WebviewRpcSchema } from './rpc.js';

/**
 * The messages of a {@link ManagedWebview}: a {@link WebviewRpc} that belongs to
 * the application, so what its page asks for runs as an operation.
 */
export interface ManagedWebviewRpc<
  S extends WebviewRpcSchema = WebviewRpcSchema,
> extends WebviewRpc<S> {
  /**
   * Registers the handler for a request the page may send. Each request is an
   * operation, as the call of a command is, so `context` has a logger, progress,
   * and what a handler tells and asks the user with. `context.signal` aborts when
   * the page gives the request up, when the content goes away and when the
   * application stops.
   *
   * What the handler returns is the page's answer. An error it throws is logged,
   * and the `request` of the page ends with it.
   *
   * One handler is stored per method. Registering another replaces it; dispose
   * the earlier registration first, because either registration's disposer
   * removes the method entry.
   *
   * @example
   * ```ts
   * panel.rpc.onRequest('remove', async (name, context) => {
   *   if (!(await context.notify.confirm(`Remove ${name}?`))) return false;
   *   await repository.remove(name, context.signal);
   *   return true;
   * });
   * ```
   */
  onRequest<K extends keyof NonNullable<S['hostRequests']>>(
    method: K,
    handler: (
      params: NonNullable<S['hostRequests']>[K]['params'],
      context: OperationContext
    ) =>
      | NonNullable<S['hostRequests']>[K]['result']
      | Promise<NonNullable<S['hostRequests']>[K]['result']>
  ): { dispose(): void };
}

/**
 * A webview the framework manages: HTML, a typed RPC channel, and cleanup that
 * happens once however the content goes away.
 */
export interface ManagedWebview<S extends WebviewRpcSchema = WebviewRpcSchema> {
  /**
   * Replaces the rendered HTML. The caller owns the complete document and its
   * CSP; this method performs no sanitization.
   */
  setHtml(html: string): void;

  /**
   * Renders a template file shipped with the extension.
   *
   * Placeholders:
   * - `{{name}}` — the value, HTML-escaped
   * - `{{raw:name}}` — the value verbatim, which is an injection vector unless
   *   you produced the value yourself
   * - `{{webviewUri:media/app.js}}` — a uri the content may actually load
   *
   * @example
   * ```ts
   * await panel.setHtmlFromTemplate('media/editor.html', {
   *   title: 'Editor',
   *   cspSource: panel.cspSource,
   * });
   * ```
   */
  setHtmlFromTemplate(
    templatePath: string,
    variables?: Readonly<Record<string, string>>
  ): Promise<void>;

  /**
   * Sends a raw message accepted by the platform's webview serialization
   * boundary. For request/response, use {@link ManagedWebview.rpc}. Resolves
   * false when the platform reports that the content is no longer live.
   */
  post(message: unknown): Promise<boolean>;

  /**
   * Subscribes to raw, untrusted messages from the page, which no protocol
   * checks. The caller owns the returned registration. For request/response,
   * prefer {@link ManagedWebview.rpc}.
   */
  onMessage(listener: (message: unknown) => void): PlatformRegistration;

  /** Rewrites an extension-relative path into a uri the content may load. */
  asWebviewUri(extensionRelativePath: string): string;

  /** The source a content security policy has to allow. */
  readonly cspSource: string;

  /**
   * Typed request/response and events over the raw message channel. What the page
   * sends is checked when the panel or the view has a `protocol`. The types alone
   * check nothing at runtime.
   */
  readonly rpc: ManagedWebviewRpc<S>;
}

/**
 * A managed webview living in its own editor tab, opened by the extension or
 * brought back by VS Code when a window reopens.
 *
 * The user can close it at any moment. After that `patch` does nothing,
 * `active` and `visible` are `false` and `column` is `undefined`, so work that
 * finishes late has nothing to check first. `reveal` and `setHtml` throw:
 * there is no panel to show anything in, and another has to be opened.
 */
export interface ManagedWebviewPanel<
  S extends WebviewRpcSchema = WebviewRpcSchema,
> extends ManagedWebview<S> {
  /**
   * Whether the panel is the active editor. A panel that has just been opened
   * says `true`, also with `preserveFocus`, until VS Code has reported.
   */
  readonly active: boolean;

  /** Whether the panel is in front in its column. */
  readonly visible: boolean;

  /**
   * The editor column the panel is in, or `undefined` until VS Code has said
   * which that is: for a moment after a panel is opened in the active column or
   * beside it, and after one is brought back.
   */
  readonly column: number | undefined;

  /**
   * Changes the title and the icon of the tab. A field left out stays as it
   * is, and `null` takes the icon away.
   *
   * @example
   * ```ts
   * panel.patch({ title: 'Report (2 failed)', icon: 'error' });
   * panel.patch({ icon: { light: 'media/light.svg', dark: 'media/dark.svg' } });
   * ```
   */
  patch(fields: WebviewPanelFields): void;

  /** Brings the panel to the front, in the column it is in or in another. */
  reveal(column?: number, options?: ViewShowOptions): void;
  /** Fires when the panel is shown or hidden. */
  onDidChangeVisibility(listener: (visible: boolean) => void): PlatformRegistration;
  /**
   * Fires when the panel is shown, hidden, moved to another column, or gains or
   * loses the focus. The caller owns the subscription.
   */
  onDidChangeViewState(listener: (state: WebviewPanelViewState) => void): PlatformRegistration;
  /** Fires when the panel goes away, including when the user closes the tab. */
  onDidDispose(listener: () => void): PlatformRegistration;
  /** Closes the panel. */
  dispose(): void;
}

/** What {@link WebviewService.openPanel} is given. */
export interface OpenPanelOptions<
  S extends WebviewRpcSchema = WebviewRpcSchema,
> extends WebviewPanelRequest {
  /**
   * The messages of the panel, with the checks on what its page sends. Made with
   * `defineWebviewProtocol`. Without one, what arrives is not checked.
   */
  readonly protocol?: WebviewProtocol<S> | undefined;
}

/** Opening webview panels. */
export interface WebviewService {
  /**
   * Opens a panel.
   *
   * The application owns it: a panel still open when the extension stops is
   * closed with everything else, so nothing is parked on
   * `context.subscriptions` and nothing outlives the host.
   *
   * @example
   * ```ts
   * module.commands.handle(OpenPreview, {
   *   inject: { webviews: Webviews },
   *   execute: async (_context, _args, { webviews }) => {
   *     const panel = webviews.openPanel({ viewType: 'sample.preview', title: 'Preview' });
   *     await panel.setHtmlFromTemplate('media/preview.html');
   *   },
   * });
   * ```
   */
  openPanel<S extends WebviewRpcSchema = WebviewRpcSchema>(
    options: OpenPanelOptions<S>
  ): ManagedWebviewPanel<S>;
}

/**
 * Injects the application's {@link WebviewService}.
 *
 * @group Injection tokens
 */
export const Webviews: ServiceToken<WebviewService> =
  serviceToken<WebviewService>('framework.webviews');

/** Matches `{{webviewUri:path}}`. */
const WEBVIEW_URI = /\{\{webviewUri:([^}]+)\}\}/g;
/** Matches `{{name}}` and `{{raw:name}}`. */
const PLACEHOLDER = /\{\{(raw:)?([^}]+)\}\}/g;

/**
 * Fills a template's placeholders.
 *
 * Values are substituted in a single pass, so a value that happens to contain
 * `{{...}}` is never expanded in turn — transitive expansion would be both
 * order-dependent and an injection vector.
 */
function renderTemplate(
  template: string,
  variables: Readonly<Record<string, string>>,
  toWebviewUri: (path: string) => string
): string {
  const withUris = template.replace(WEBVIEW_URI, (_whole, path: string) =>
    toWebviewUri(path.trim())
  );
  return withUris.replace(PLACEHOLDER, (whole, raw: string | undefined, key: string) => {
    // Own keys only. A plain lookup also finds what every object inherits, so
    // `{{constructor}}` or `{{toString}}` in a template would be handed a
    // function instead of being left in place like any other unknown name.
    const name = key.trim();
    const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
    if (value === undefined) {
      return whole;
    }
    return raw === undefined ? escapeHtml(value) : value;
  });
}

/** The page of a view, or of the panels of one `viewType`, as the application sees it. */
export interface WebviewPage extends PageChecks {
  /** Starts what the page asks for. */
  readonly operations: OperationsService;
}

/**
 * Wraps a platform surface with the RPC channel and template rendering.
 *
 * `disposeOnce` is shared by the caller's `dispose()` and by the platform's own
 * teardown, because a user closing a tab fires the native event without anyone
 * calling `dispose()` — and if the RPC channel is not closed on that path, its
 * pending requests hang forever instead of rejecting.
 */
function manage<S extends WebviewRpcSchema>(
  capability: WebviewCapability,
  surface: WebviewSurface,
  page: WebviewPage
): ManagedWebview<S> & { disposeOnce(): void } {
  const channel = checkedRpc(createWebviewRpc<S>(surface), page);
  const rpc: ManagedWebviewRpc<S> = {
    ...channel,
    onRequest: (method, handler) =>
      channel.onRequest(method, (params, { signal }) =>
        page.operations.run(
          `${page.name}:${String(method)}`,
          (context) => handler(params, context),
          { signal }
        )
      ),
  };
  let disposed = false;

  return {
    setHtml: (html) => {
      surface.setHtml(html);
    },

    async setHtmlFromTemplate(templatePath, variables = {}): Promise<void> {
      const template = await capability.readExtensionFile(templatePath);
      surface.setHtml(renderTemplate(template, variables, (path) => surface.asWebviewUri(path)));
    },

    post: (message) => surface.postMessage(message),
    onMessage: (listener) => surface.onDidReceiveMessage(listener),
    asWebviewUri: (path) => surface.asWebviewUri(path),
    get cspSource(): string {
      return surface.cspSource;
    },
    rpc,

    disposeOnce(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      rpc.dispose();
    },
  };
}

/**
 * Makes a managed panel of managed content and the panel it is in.
 *
 * One function for both ways a panel comes about, because a *restored* panel
 * arrives from the platform's serializer rather than from `openPanel`, and has
 * to end up with the same shape. What changes while the panel is open is read
 * from the surface each time: spreading an object that has a getter copies the
 * value it had at that moment.
 */
export function managedPanel<S extends WebviewRpcSchema>(
  content: ManagedWebview<S>,
  surface: WebviewPanelSurface
): ManagedWebviewPanel<S> {
  return {
    ...content,
    get cspSource(): string {
      return content.cspSource;
    },
    get active(): boolean {
      return surface.active;
    },
    get visible(): boolean {
      return surface.visible;
    },
    get column(): number | undefined {
      return surface.column;
    },
    patch: (fields) => {
      surface.patch(fields);
    },
    reveal: (column, options) => {
      surface.reveal(column, options);
    },
    onDidChangeVisibility: (listener) => surface.onDidChangeVisibility(listener),
    onDidChangeViewState: (listener) => surface.onDidChangeViewState(listener),
    onDidDispose: (listener) => surface.onDidDispose(listener),
    dispose: () => {
      surface.dispose();
    },
  };
}

/** A surface the platform created and will retire on its own schedule. */
type PlatformOwnedSurface = WebviewSurface & {
  onDidDispose(listener: () => void): PlatformRegistration;
};

/** One surface the platform handed over, as its module is given it. */
export interface TrackedWebview<S extends WebviewRpcSchema = WebviewRpcSchema> {
  readonly content: ManagedWebview<S>;
  /** Aborts when the platform retires the surface, or the module unbinds. */
  readonly signal: AbortSignal;
}

/**
 * Manages the surfaces the platform hands a module: each incarnation of a
 * declared view, and each restored panel.
 *
 * The platform owns these, not the application, so two things have to end a
 * surface's RPC channel. Its own dispose event does when the platform retires
 * it — the user closes the tab, or a view is torn down — and `disposeAll` does
 * for whatever is still on screen when the module unbinds, because nothing
 * fires a dispose event for a surface that outlives the application. Without
 * either, a request in flight stays pending for good and a running handler is
 * never told to stop. The surface's signal aborts at the same two moments.
 *
 * One tracker per declaration; the caller hands `disposeAll` to the scope that
 * owns the declaration's registration.
 */
export function trackWebviewSurfaces(
  capability: WebviewCapability,
  page: WebviewPage
): {
  /** Wraps one surface and closes its channel when the platform retires it. */
  manage<S extends WebviewRpcSchema = WebviewRpcSchema>(
    surface: PlatformOwnedSurface
  ): TrackedWebview<S>;
  /** Closes the channel of every surface still live. Idempotent. */
  disposeAll(): void;
} {
  const live = new Set<(reason: CancellationReason) => void>();

  return {
    manage<S extends WebviewRpcSchema = WebviewRpcSchema>(
      surface: PlatformOwnedSurface
    ): TrackedWebview<S> {
      const content = manage<S>(capability, surface, page);
      const ended = new AbortController();
      const end = (reason: CancellationReason): void => {
        live.delete(end);
        content.disposeOnce();
        ended.abort(new OperationCancelledError(reason));
      };
      live.add(end);
      surface.onDidDispose(() => {
        end(CancellationReason.VSCodeRequest);
      });
      return { content, signal: ended.signal };
    },

    disposeAll(): void {
      for (const end of [...live]) {
        end(CancellationReason.ApplicationStopping);
      }
    },
  };
}

/**
 * Builds the webview service over a capability.
 *
 * The service owns every panel it opened. Disposing it — which the container
 * does when the application stops — closes them.
 *
 * @example
 * ```ts
 * const webviews = createWebviewService(capability, { operations, logger });
 * const panel = webviews.openPanel({ viewType: 'sample.preview', title: 'Preview' });
 * ```
 */
export function createWebviewService(
  capability: WebviewCapability,
  application: Pick<WebviewPage, 'operations' | 'logger'>
): WebviewService & { dispose(): void } {
  const open = new Set<{ dispose(): void }>();

  return {
    openPanel<S extends WebviewRpcSchema = WebviewRpcSchema>({
      protocol,
      ...request
    }: OpenPanelOptions<S>): ManagedWebviewPanel<S> {
      const surface: WebviewPanelSurface = capability.createPanel(request);
      const core = manage<S>(capability, surface, {
        ...application,
        name: request.viewType,
        protocol,
      });
      const panel = managedPanel(core, surface);

      const tracked = {
        dispose(): void {
          surface.dispose();
        },
      };
      open.add(tracked);

      // The native event is the single point every teardown path passes
      // through: the user closing the tab, `panel.dispose()`, and the service
      // being disposed on shutdown all end up here exactly once.
      surface.onDidDispose(() => {
        core.disposeOnce();
        open.delete(tracked);
      });

      return panel;
    },

    dispose(): void {
      for (const panel of [...open]) {
        panel.dispose();
      }
      open.clear();
    },
  };
}
