import type {
  PlatformRegistration,
  ResourceUri,
  WatchedUri,
  WorkspaceCapability,
  WorkspaceFolderLike,
} from '../../foundation/platform/ports.js';
import { createOwnedSubscriptions } from '../../foundation/internal/subscriptions.js';
import { serviceToken } from '../../foundation/services/token.js';
import type { ServiceToken } from '../../foundation/services/token.js';

/**
 * The open workspace folders, where a resource sits among them, whether the
 * workspace is trusted, and whether it is the one of the Agents window.
 *
 * Which folder a resource is in, and how its path is written relative to it,
 * are VS Code's answers: with folders nested the innermost wins, letter case is
 * compared the way the resource's file system compares it, and with more than
 * one folder open a relative path starts with the folder's name — the same
 * text the Explorer shows. Asking VS Code rather than comparing paths here is
 * what keeps a multi-root or remote workspace from being a special case.
 *
 * Its shape is the workspace capability's, so `createFakeWorkspace` from
 * `/testing` stands in for it in a unit test of a feature that takes the
 * service, with no test host around it.
 *
 * @example
 * ```ts
 * module.commands.handle(Export, {
 *   inject: { workspace: Workspace },
 *   execute: (context, [target], { workspace }) => {
 *     if (workspace.folderOf(target) === undefined) {
 *       context.notify.warn(context.l10n.t('Choose a folder inside the workspace.'), {
 *         wait: false,
 *       });
 *       return;
 *     }
 *     context.notify.info(context.l10n.t('Exported to {0}', workspace.relativePath(target)), {
 *       wait: false,
 *     });
 *   },
 * });
 * ```
 */
export interface WorkspaceService {
  /** The open folders, in the order VS Code lists them, read when called. */
  folders(): readonly WorkspaceFolderLike[];
  /** The folder `uri` is in, the innermost when folders nest, or undefined. */
  folderOf(uri: ResourceUri): WorkspaceFolderLike | undefined;
  /**
   * `uri` relative to the folder it is in, with `/` between segments.
   *
   * A resource in no folder comes back as its file system path. A folder
   * itself is looked up from the directory it sits in, so it is named relative
   * to a folder around that directory, or comes back as its file system path
   * when there is none.
   *
   * @param includeFolderName - Start with the folder's name. When omitted, it
   *   does exactly when more than one folder is open, as the Explorer does.
   */
  relativePath(uri: WatchedUri, includeFolderName?: boolean): string;
  /**
   * Calls `listener` after folders are added, removed or changed.
   *
   * The caller owns the subscription. One still open when the application
   * stops is released with it, so a forgotten one lasts for the session rather
   * than past it.
   */
  onDidChangeFolders(listener: () => void): PlatformRegistration;
  /**
   * Whether the user trusts the workspace, read when called.
   *
   * An extension that supports Restricted Mode keeps running in an untrusted
   * window, so this is what a feature asks before it runs something the
   * workspace's files could have chosen — a tool path from a workspace
   * setting, a script, a file outside the folder. A module's
   * `requires: { trust: true }` is the other tool: it refuses activation
   * outright, and is read once.
   */
  isTrusted(): boolean;
  /**
   * Calls `listener` when the user grants the workspace trust.
   *
   * Trust can be granted while the extension is running, so this is where it
   * picks up what it declined to do before: read the file it skipped, start
   * the watcher it held back. VS Code has no matching event for trust being
   * withdrawn. The subscription is owned and released like
   * {@link WorkspaceService.onDidChangeFolders}'s.
   *
   * @example
   * ```ts
   * module.hostedServices.add({
   *   id: 'presets.loader',
   *   inject: { workspace: Workspace },
   *   start: async (context, { workspace }) => {
   *     if (workspace.isTrusted()) {
   *       await load(context);
   *     }
   *     workspace.onDidGrantTrust(() => void load(context));
   *   },
   * });
   * ```
   */
  onDidGrantTrust(listener: () => void): PlatformRegistration;
  /**
   * Whether the extension runs in VS Code's Agents window, read when called.
   *
   * The folders there are those of the agent session the user is looking at,
   * and change when they turn to another. A session can span projects, so a
   * resource outside the folders can still be part of the work. The window has
   * no status bar and no views of extensions: a declared one is created without
   * an error, and the user never sees it.
   *
   * VS Code says it from 1.150 on. Before that the answer is `false` in every
   * window. An extension that has code runs there only when its `package.json`
   * declares `capabilities.agentsWindow`, or the user turned it on.
   *
   * @example
   * ```ts
   * status.update(text);
   * if (workspace.isAgentManaged()) {
   *   // No status bar to read it from.
   *   context.notify.info(text, { wait: false });
   * }
   * ```
   */
  isAgentManaged(): boolean;
}

/**
 * Injects the application's {@link WorkspaceService}.
 *
 * @group Injection tokens
 */
export const Workspace: ServiceToken<WorkspaceService> =
  serviceToken<WorkspaceService>('framework.workspace');

/**
 * Builds the workspace service over a capability.
 *
 * The service tracks the subscriptions it hands out so that disposing it
 * releases the ones still open, and forgets one its caller disposed.
 *
 * @example
 * ```ts
 * const workspace = createWorkspaceService(capability);
 * const names = workspace.folders().map((folder) => folder.name);
 * ```
 */
export function createWorkspaceService(
  capability: WorkspaceCapability
): WorkspaceService & { dispose(): void } {
  const subscriptions = createOwnedSubscriptions();

  return {
    folders: () => capability.folders(),

    folderOf: (uri) => capability.folderOf(uri),

    relativePath: (uri, includeFolderName) => capability.relativePath(uri, includeFolderName),

    onDidChangeFolders: (listener) =>
      subscriptions.track(() => capability.onDidChangeFolders(listener)),

    isTrusted: () => capability.isTrusted(),

    onDidGrantTrust: (listener) => subscriptions.track(() => capability.onDidGrantTrust(listener)),

    isAgentManaged: () => capability.isAgentManaged(),

    dispose: () => {
      subscriptions.dispose();
    },
  };
}
