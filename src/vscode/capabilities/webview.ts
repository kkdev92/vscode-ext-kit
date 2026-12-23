/**
 * Webview adapter: the trusted extension-host side of the VS Code boundary.
 *
 * This file resolves extension-relative resources and wraps native panels/views.
 * HTML construction, CSP policy and RPC envelope validation live above the port.
 * A webview is still an untrusted message boundary; this adapter deliberately
 * does not reinterpret arbitrary messages as typed values.
 */
import * as vscode from 'vscode';

import type {
  PlatformRegistration,
  WebviewCapability,
  WebviewContentOptions,
  WebviewPanelIcon,
  WebviewPanelRequest,
  WebviewPanelSurface,
  WebviewSurface,
  WebviewViewHandle,
  WebviewViewRequest,
  WebviewViewResolution,
  WebviewViewSurface,
} from '../../foundation/platform/ports.js';
import { openView } from './view.js';

/**
 * The real webview surface, backed by `vscode.window.createWebviewPanel` and
 * `registerWebviewViewProvider`.
 *
 * Paths cross the port, not URIs: building a URI correctly for remote and
 * virtual file systems is exactly the sort of thing only the platform can do,
 * so it happens here and nowhere else.
 */

/** Resolves an extension-relative path against the extension's own root. */
function resolve(extensionUri: vscode.Uri, path: string): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, path);
}

function toContentOptions(
  extensionUri: vscode.Uri,
  request: WebviewContentOptions
): vscode.WebviewOptions {
  // Defaults are extension-relative allow-list roots, never the workspace or
  // filesystem root. Supplying [] deliberately denies all local resources.
  return {
    ...(request.enableScripts === undefined ? {} : { enableScripts: request.enableScripts }),
    ...('enableForms' in request && request.enableForms !== undefined
      ? { enableForms: request.enableForms }
      : {}),
    localResourceRoots: (request.localResourceRoots ?? ['media', 'dist']).map((path) =>
      resolve(extensionUri, path)
    ),
  };
}

/**
 * Wraps a native webview as the minimal shared surface.
 * The wrapper does not own the native view; the panel/provider registration or
 * VS Code controls its lifetime. Message subscriptions return their native
 * disposable unchanged, so the managed caller—not this adapter—must release
 * subscriptions when its own webview lifetime ends.
 */
function toSurface(extensionUri: vscode.Uri, webview: vscode.Webview): WebviewSurface {
  return {
    postMessage: (message) => Promise.resolve(webview.postMessage(message)),
    onDidReceiveMessage: (listener) => webview.onDidReceiveMessage(listener),
    setHtml(html: string): void {
      webview.html = html;
    },
    get cspSource(): string {
      return webview.cspSource;
    },
    asWebviewUri: (path) => webview.asWebviewUri(resolve(extensionUri, path)).toString(),
  };
}

/** Turns a tab icon into the platform's own: a theme icon, or two files of the extension. */
function toIconPath(extensionUri: vscode.Uri, icon: WebviewPanelIcon): vscode.IconPath {
  return typeof icon === 'string'
    ? new vscode.ThemeIcon(icon)
    : { light: resolve(extensionUri, icon.light), dark: resolve(extensionUri, icon.dark) };
}

/**
 * Adds the panel-only operations to the shared surface.
 * Native disposal is forwarded rather than inferred from a failed postMessage.
 * Managed callers can use that event for RPC and listener cleanup; this adapter
 * itself does not own either policy.
 */
function toPanelSurface(
  extensionUri: vscode.Uri,
  panel: vscode.WebviewPanel,
  restored = false
): WebviewPanelSurface {
  // A closed panel throws at whatever is read from it or assigned to it, and
  // the user can close one at any moment. So this remembers that it is closed,
  // and what a caller finds then is what the port says.
  let closed = false;
  panel.onDidDispose(() => {
    closed = true;
  });

  // VS Code hands over a panel it brings back with its column counted from 0
  // instead of 1, and with the right one as soon as it reports the panel's
  // state. Until then the column is not known.
  let placed = !restored;
  if (restored) {
    panel.onDidChangeViewState(() => {
      placed = true;
    });
  }

  return {
    ...toSurface(extensionUri, panel.webview),
    get active(): boolean {
      return !closed && panel.active;
    },
    get visible(): boolean {
      return !closed && panel.visible;
    },
    get column(): number | undefined {
      return closed || !placed ? undefined : panel.viewColumn;
    },
    patch(fields): void {
      if (closed) {
        return;
      }
      if (fields.title !== undefined) {
        panel.title = fields.title;
      }
      if (fields.icon !== undefined) {
        // Assigning `undefined` is how the platform takes an icon away, which
        // the typings leave out for an optional property.
        (panel as { iconPath: vscode.IconPath | undefined }).iconPath =
          fields.icon === null ? undefined : toIconPath(extensionUri, fields.icon);
      }
    },
    reveal(column, options): void {
      panel.reveal(column, options?.preserveFocus);
    },
    // The native event carries no visibility flag, so it is read off the panel
    // at the moment it fires. It also fires when only focus or the column
    // changed, so the last value is remembered per subscription: a panel that
    // stays on screen while focus moves around it has not been shown or hidden.
    onDidChangeVisibility: (listener) => {
      let visible = !closed && panel.visible;
      return panel.onDidChangeViewState(() => {
        if (panel.visible === visible) {
          return;
        }
        visible = panel.visible;
        listener(visible);
      });
    },
    onDidChangeViewState: (listener) =>
      panel.onDidChangeViewState(() => {
        listener({ active: panel.active, visible: panel.visible, column: panel.viewColumn });
      }),
    onDidDispose: (listener) => panel.onDidDispose(listener),
    dispose(): void {
      panel.dispose();
    },
  };
}

/**
 * Adds the view-only operations to the shared surface.
 *
 * The fields and the events live on the view, not on the webview it holds,
 * which is why they are attached here: above the port there is nothing left
 * that knows one incarnation from the next.
 */
function toViewSurface(extensionUri: vscode.Uri, view: vscode.WebviewView): WebviewViewSurface {
  // As with a panel: whatever is assigned to a view that has gone throws.
  let gone = false;
  view.onDidDispose(() => {
    gone = true;
  });
  // Assigning `undefined` is how the platform takes a field back, which the
  // typings leave out for an optional property.
  const native = view as {
    title: string | undefined;
    description: string | undefined;
    badge: vscode.ViewBadge | undefined;
  };

  return {
    ...toSurface(extensionUri, view.webview),
    get visible(): boolean {
      return !gone && view.visible;
    },
    patch(fields): void {
      if (gone) {
        return;
      }
      if (fields.title !== undefined) {
        native.title = fields.title ?? undefined;
      }
      if (fields.description !== undefined) {
        native.description = fields.description ?? undefined;
      }
      if (fields.badge !== undefined) {
        native.badge = fields.badge ?? undefined;
      }
    },
    onDidChangeVisibility: (listener) =>
      view.onDidChangeVisibility(() => {
        listener(view.visible);
      }),
    onDidDispose: (listener) => view.onDidDispose(listener),
  };
}

/**
 * Creates the real webview capability for one extension root.
 *
 * Provider resolution happens once per incarnation of a view — one that is only
 * hidden keeps its own, one that was taken away gets a new one — and each
 * callback receives a fresh surface carrying that incarnation's `onDidDispose`,
 * with the state the content saved and the token that says it is no longer
 * needed.
 *
 * @example
 * ```ts
 * const capability = createVSCodeWebviewCapability(extensionContext.extensionUri);
 * const panel = capability.createPanel({ viewType: 'sample.preview', title: 'Preview' });
 * ```
 */
export function createVSCodeWebviewCapability(extensionUri: vscode.Uri): WebviewCapability {
  return {
    createPanel(request: WebviewPanelRequest): WebviewPanelSurface {
      const viewColumn = request.column ?? vscode.ViewColumn.One;
      const panel = vscode.window.createWebviewPanel(
        request.viewType,
        request.title,
        request.preserveFocus === undefined
          ? viewColumn
          : { viewColumn, preserveFocus: request.preserveFocus },
        {
          ...toContentOptions(extensionUri, request),
          ...(request.retainContextWhenHidden === undefined
            ? {}
            : { retainContextWhenHidden: request.retainContextWhenHidden }),
          ...(request.enableFindWidget === undefined
            ? {}
            : { enableFindWidget: request.enableFindWidget }),
        }
      );

      const surface = toPanelSurface(extensionUri, panel);
      surface.patch({ icon: request.icon });
      return surface;
    },

    registerViewProvider(
      viewId: string,
      resolveView: (
        surface: WebviewViewSurface,
        resolution: WebviewViewResolution
      ) => void | Promise<void>,
      options: WebviewViewRequest
    ): WebviewViewHandle {
      const registration = vscode.window.registerWebviewViewProvider(
        viewId,
        {
          async resolveWebviewView(
            view: vscode.WebviewView,
            context: vscode.WebviewViewResolveContext,
            token: vscode.CancellationToken
          ): Promise<void> {
            view.webview.options = toContentOptions(extensionUri, options);
            await resolveView(toViewSurface(extensionUri, view), { state: context.state, token });
          },
        },
        options.retainContextWhenHidden === undefined
          ? {}
          : {
              webviewOptions: { retainContextWhenHidden: options.retainContextWhenHidden },
            }
      );
      return {
        show: (show) => openView(viewId, show),
        dispose: () => {
          registration.dispose();
        },
      };
    },

    registerPanelSerializer(
      viewType: string,
      restore: (surface: WebviewPanelSurface, state: unknown) => void | Promise<void>,
      options?: WebviewContentOptions
    ): PlatformRegistration {
      return vscode.window.registerWebviewPanelSerializer(viewType, {
        async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
          // What was saved is what the panel was opened with, and an earlier
          // version of the extension may have opened it.
          if (options !== undefined) {
            panel.webview.options = toContentOptions(extensionUri, options);
          }
          // Saved webview state enters the framework as `unknown`. The restore
          // callback is responsible for validating it before use; the adapter
          // must not cast it for convenience.
          await restore(toPanelSurface(extensionUri, panel, true), state);
        },
      });
    },

    async readExtensionFile(extensionRelativePath: string): Promise<string> {
      // `workspace.fs` rather than `node:fs`, so a template loads in the web
      // extension host and over a remote connection as well.
      const bytes = await vscode.workspace.fs.readFile(
        resolve(extensionUri, extensionRelativePath)
      );
      return new TextDecoder().decode(bytes);
    },
  };
}
