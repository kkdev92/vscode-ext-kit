import { frozenCopy, frozenIfArray } from '../../../foundation/internal/immutable.js';
import { serviceToken } from '../../../foundation/services/token.js';
import type { ServiceMap, ServiceToken } from '../../../foundation/services/token.js';
import type {
  WebviewContentOptions,
  WebviewViewRequest,
} from '../../../foundation/platform/ports.js';
import type { WebviewProtocol } from './messages.js';
import type { WebviewRpcSchema } from './rpc.js';
import type { ManagedWebviewView, WebviewViewResolveContext } from './view.js';

/** Copies and freezes what a webview may do, the list of folders in it included. */
export function sealedContentOptions<T extends WebviewContentOptions>(options: T): T {
  return frozenCopy(
    options.localResourceRoots === undefined
      ? options
      : { ...options, localResourceRoots: frozenIfArray(options.localResourceRoots) }
  );
}

/**
 * Options for {@link defineWebviewView}. `id` must be unique across the compiled
 * application; duplicate declarations fail preflight.
 */
export interface DefineWebviewViewOptions<
  S extends WebviewRpcSchema = WebviewRpcSchema,
> extends WebviewViewRequest {
  /** View id, matching the `views` contribution in package.json. */
  readonly id: string;
  /**
   * The messages of the view, with the checks on what its page sends. Made with
   * `defineWebviewProtocol`. Without one, what arrives is not checked. Messages
   * with a `state` need one, because `resolve` is handed what the page saved.
   */
  readonly protocol?: WebviewProtocol<S>;
}

/** A declared webview view, whose controller is injectable under `token`. */
export interface WebviewViewDefinition<
  S extends WebviewRpcSchema = WebviewRpcSchema,
> extends DefineWebviewViewOptions<S> {
  /** Token the {@link ManagedWebviewView} controller is registered under. */
  readonly token: ServiceToken<ManagedWebviewView<S>>;
}

/**
 * Declares a webview view the extension goes on using after it has been filled
 * in: to send to it while it is there, to put a number on its icon, to open it.
 *
 * Give it the schema of the messages, or a `protocol`, which also checks what
 * the page sends. The content its `resolve` is handed and the controller's
 * `current` are then both held to that schema.
 *
 * A view that is only filled in needs no declaration; hand
 * `module.webviews.addView` its `id` and `resolve`.
 *
 * @example
 * ```ts
 * interface TaskSchema extends WebviewRpcSchema {
 *   hostEvents: { tasks: readonly string[] };
 * }
 * export const TaskView = defineWebviewView<TaskSchema>({
 *   id: 'sample.tasks',
 *   enableScripts: true,
 * });
 *
 * module.webviews.addView(TaskView, {
 *   resolve: (content) => content.setHtmlFromTemplate('media/tasks.html'),
 * });
 *
 * module.commands.handle(ShowTasks, {
 *   inject: { view: TaskView.token },
 *   execute: async (_context, [tasks], { view }) => {
 *     view.patch({ badge: { value: tasks.length, tooltip: 'Open tasks' } });
 *     await view.show({ preserveFocus: true });
 *     view.current?.rpc.emit('tasks', tasks);
 *   },
 * });
 * ```
 *
 * @group Declarations
 */
export function defineWebviewView<S extends WebviewRpcSchema = WebviewRpcSchema>(
  options: DefineWebviewViewOptions<S> &
    // `resolve` is handed the state, so nobody declares one without its check.
    (unknown extends S['state'] ? unknown : { readonly protocol: WebviewProtocol<S> })
): WebviewViewDefinition<S> {
  return Object.freeze({
    ...sealedContentOptions<DefineWebviewViewOptions<S>>(options),
    token: serviceToken<ManagedWebviewView<S>>(`webviewView:${options.id}`),
  });
}

/**
 * A module-registered webview view.
 *
 * A view contributed in `package.json` is resolved lazily — VS Code calls the
 * provider the first time the user reveals it — so unlike a status bar item
 * there is nothing to create at activation beyond the registration itself.
 */
export interface WebviewViewRegistration {
  /** View id, matching the `views` contribution in package.json. */
  readonly id: string;
  /** Token of the controller, for a view declared with {@link defineWebviewView}. */
  readonly token?: ServiceToken<ManagedWebviewView>;
  /** Declared dependencies, resolved once at bind time. */
  readonly dependencies: ServiceMap;
  /**
   * Fills the view in when the user first opens it. Receives the managed
   * webview; the return value is awaited, so setting HTML from a template is
   * straightforward.
   */
  readonly resolve: (
    view: unknown,
    injected: Readonly<Record<string, unknown>>,
    context: WebviewViewResolveContext
  ) => unknown;
  /** Content options for the view. */
  readonly options: WebviewViewRequest;
  /** The checks on what its page sends. */
  readonly protocol?: WebviewProtocol;
  /** Module that registered this view. */
  readonly moduleId: string;
}

/**
 * A module-registered panel restorer.
 *
 * VS Code calls it when a window reopens with a panel of this `viewType` still
 * in its tab layout, handing back whatever the content saved with
 * `setState()`.
 */
export interface WebviewPanelSerializerDefinition {
  /** The panel kind this restores, matching what `openPanel` was given. */
  readonly viewType: string;
  /** Declared dependencies, resolved once at bind time. */
  readonly dependencies: ServiceMap;
  /**
   * Fills the restored panel back in. `state` originates in webview content
   * and is untrusted at runtime. The `protocol` checks it when it has a schema
   * for one; otherwise the restorer must do so before use.
   */
  readonly restore: (
    panel: unknown,
    state: unknown,
    injected: Readonly<Record<string, unknown>>
  ) => unknown;
  /** Content options for the restored panel, in place of the ones saved with it. */
  readonly options?: WebviewContentOptions;
  /** The checks on what its page sends. */
  readonly protocol?: WebviewProtocol;
  /** Module that registered this restorer. */
  readonly moduleId: string;
}
