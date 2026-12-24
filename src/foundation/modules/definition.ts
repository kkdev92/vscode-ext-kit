/**
 * Definition stage of the extension construction pipeline.
 *
 * A `defineModule` callback records declarations only. It does not resolve
 * services, register with VS Code or perform asynchronous initialisation. The
 * resulting `ModuleDefinition` is later combined and validated by
 * `compileApplication`, then bound transactionally by `createApplication`.
 *
 * Registration helpers in this file preserve the compiler boundary: callbacks
 * and opaque application objects keep their identity, while framework-owned
 * maps, arrays and option bags normalized here are snapshotted and frozen. A
 * configure callback is synchronous, and no partial `ModuleDefinition` is
 * published if it throws; runtime work belongs in handlers or hosted services.
 */
import type { CommandContract } from '../commands/contract.js';
import type { CommandDefinition, TextEditorCommandDefinition } from '../commands/definition.js';
import { isWhileRunning } from '../commands/overlap.js';
import type { WhileRunning } from '../commands/overlap.js';
import type {
  HostedServiceContext,
  HostedServiceStopContext,
} from '../hosted-services/definition.js';
import type { HostedServiceDefinition } from '../hosted-services/definition.js';
import { declared } from '../internal/declared.js';
import { AsyncCallbackError } from '../internal/errors.js';
import { frozenCopy, frozenIfArray } from '../internal/immutable.js';
import { claimRejection, isThenable } from '../internal/thenable.js';
import type { ModuleCompatibility, ModuleRequirements } from './compatibility.js';
import type { OperationContext } from '../operations/context.js';
import type { ServiceDescriptor } from '../services/descriptors.js';
import { ServiceLifetime } from '../services/descriptors.js';
import type { Injected, ServiceMap, ServiceToken } from '../services/token.js';
import type { RawRegistrationContext, RawRegistrationDefinition } from '../raw/definition.js';
import type {
  SettingSpecs,
  SettingsDefinition,
  SettingsRegistration,
} from '../settings/definition.js';
import type {
  SecretDefinition,
  SecretRegistration,
  StorageDefinition,
  StorageRegistration,
} from '../../capabilities/storage/definition.js';
import type {
  LanguageStatusItemDefinition,
  StatusBarItemDefinition,
} from '../../capabilities/ui/definition.js';
import type { ActiveEditor } from '../../capabilities/editor/editor.js';
import type {
  EditorWatcherEvent,
  EditorWatcherEventType,
  EditorWatcherOptions,
} from '../../capabilities/editor/editor-watcher.js';
import type { EditorWatcherDefinition } from '../../capabilities/editor/watcher-definition.js';
import type {
  TreeViewDefinition,
  TreeViewRegistration,
} from '../../capabilities/views/definition.js';
import { sealedContentOptions } from '../../capabilities/views/webview/definition.js';
import type {
  WebviewPanelSerializerDefinition,
  WebviewViewDefinition,
  WebviewViewRegistration,
} from '../../capabilities/views/webview/definition.js';
import type { ManagedWebview, ManagedWebviewPanel } from '../../capabilities/views/webview/host.js';
import type {
  WebviewProtocol,
  WebviewSavedState,
} from '../../capabilities/views/webview/messages.js';
import type { WebviewRpcSchema } from '../../capabilities/views/webview/rpc.js';
import type { WebviewViewResolveContext } from '../../capabilities/views/webview/view.js';
import type {
  TreeDataSource,
  TreeViewOptionsLike,
  WebviewContentOptions,
  WebviewViewRequest,
} from '../platform/ports.js';
import type {
  FileWatcherEvent,
  FileWatcherOptions,
} from '../../capabilities/workspace/filewatcher.js';
import type { FileWatcherDefinition } from '../../capabilities/workspace/watcher-definition.js';

/**
 * Records service descriptors for the Module.
 *
 * Factories are synchronous and lazy: registration creates no instance.
 * Dependencies must be declared in the overload's `inject` map so plan
 * preflight can validate the graph and lifetime rules before activation.
 */
export interface ServiceCollection {
  /** Registers a lazily-created Application singleton with no dependencies. */
  singleton<T>(token: ServiceToken<T>, create: () => T): void;
  /** Registers a lazily-created Application singleton with declared dependencies. */
  singleton<T, TMap extends ServiceMap>(
    token: ServiceToken<T>,
    registration: {
      readonly inject: TMap;
      readonly create: (injected: Injected<TMap>) => T;
    }
  ): void;

  /**
   * Registers a new instance for every resolution, with no dependencies.
   * Disposable transients must tear down synchronously.
   */
  transient<T>(token: ServiceToken<T>, create: () => T): void;
  /**
   * Registers a new instance for every resolution, with declared dependencies.
   * Disposable transients must tear down synchronously.
   */
  transient<T, TMap extends ServiceMap>(
    token: ServiceToken<T>,
    registration: {
      readonly inject: TMap;
      readonly create: (injected: Injected<TMap>) => T;
    }
  ): void;
}

/**
 * Records command handlers for the Module.
 *
 * Each invocation runs as an Operation. Dependencies are resolved for that
 * Operation, disposable transients are owned by its ResourceScope, and a plain
 * command handler's value or rejection is preserved for its caller. The text
 * editor-specific registration below documents its narrower platform contract.
 */
export interface CommandCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Handles a command with no dependencies. */
  handle<TArgs extends readonly unknown[], TResult>(
    contract: CommandContract<TArgs, TResult>,
    execute: (
      context: OperationContext,
      args: TArgs,
      injected: Injected<TUses>
    ) => TResult | Promise<TResult>
  ): void;
  /**
   * Handles a command with declared dependencies, or with a rule for a call that
   * comes while an earlier one runs.
   */
  handle<TArgs extends readonly unknown[], TResult, TMap extends ServiceMap = Record<never, never>>(
    contract: CommandContract<TArgs, TResult>,
    registration: {
      readonly inject?: TMap;
      /** Left out, calls run side by side. */
      readonly whileRunning?: WhileRunning<TArgs>;
      readonly execute: (
        context: OperationContext,
        args: TArgs,
        injected: Injected<TUses & TMap>
      ) => TResult | Promise<TResult>;
    }
  ): void;

  /**
   * Handles a command that needs an editor.
   *
   * Registered with `registerTextEditorCommand`, so VS Code only invokes it
   * with an editor focused and skips it otherwise, rather than calling a
   * handler that has to give up. Prefer it for anything that edits or reads
   * the current document.
   *
   * The trade is real, and it is VS Code's, not the framework's: the registered
   * callback has a `void` contract and runs inside the platform's edit
   * transaction. The framework can start an asynchronous Operation there, but
   * its result or rejection does not become the result of `commands.execute`.
   * Operation failures are still logged by the framework. Declare a command
   * with {@link CommandCollection.handle} instead when a caller must await the
   * result, and take the editor from `Editors.active`.
   *
   * It also does not grey the palette entry out; that is the `enablement` /
   * `commandPalette` `when` clause in package.json.
   *
   * The editor is the same {@link ActiveEditor} the `Editors` service hands
   * out, so a feature written against one works with either declaration.
   *
   * The dependency-declaring overload is listed first: overload resolution
   * takes the first match, and the no-dependency shape would otherwise absorb
   * the call.
   *
   * @example
   * ```ts
   * module.commands.handleTextEditor(UpperCase, {
   *   inject: { history: History },
   *   execute: async (_context, editor, _args, { history }) => {
   *     await editor.transformSelections((text) => text.toUpperCase());
   *     await history.record('case.upper');
   *   },
   * });
   * ```
   */
  handleTextEditor<TArgs extends readonly unknown[], TResult, TMap extends ServiceMap>(
    contract: CommandContract<TArgs, TResult>,
    registration: {
      readonly inject: TMap;
      readonly execute: (
        context: OperationContext,
        editor: ActiveEditor,
        args: TArgs,
        injected: Injected<TUses & TMap>
      ) => TResult | Promise<TResult>;
    }
  ): void;
  /** Handles a text editor command with no dependencies. */
  handleTextEditor<TArgs extends readonly unknown[], TResult>(
    contract: CommandContract<TArgs, TResult>,
    execute: (
      context: OperationContext,
      editor: ActiveEditor,
      args: TArgs,
      injected: Injected<TUses>
    ) => TResult | Promise<TResult>
  ): void;
}

/**
 * Records long-lived Application work. Start order is declaration order; stop
 * order is the reverse, and the same injected instances are passed to both.
 * Background loops must observe `context.signal`; the Host observes their
 * promise and waits for settlement only within the shared shutdown budget.
 * Non-cooperative work can outlive that budget.
 *
 * The dependency-declaring overload is listed first: overload resolution takes the
 * first match, and the no-dependency shape would otherwise absorb the call and
 * leave the callback parameters untyped.
 */
export interface HostedServiceCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Adds a hosted service with declared dependencies. */
  add<TMap extends ServiceMap>(definition: {
    readonly id: string;
    readonly inject: TMap;
    readonly start?: (
      context: HostedServiceContext,
      injected: Injected<TUses & TMap>
    ) => void | Promise<void>;
    readonly stop?: (
      context: HostedServiceStopContext,
      injected: Injected<TUses & TMap>
    ) => void | Promise<void>;
  }): void;
  /** Adds a hosted service needing only the module's ambient set. */
  add(definition: {
    readonly id: string;
    readonly start?: (
      context: HostedServiceContext,
      injected: Injected<TUses>
    ) => void | Promise<void>;
    readonly stop?: (
      context: HostedServiceStopContext,
      injected: Injected<TUses>
    ) => void | Promise<void>;
  }): void;

  /**
   * Adds a background loop with declared dependencies. A rejection is logged
   * and diagnosed; it does not fail an already-running Application.
   */
  background<TMap extends ServiceMap>(definition: {
    readonly id: string;
    readonly inject: TMap;
    readonly run: (
      context: HostedServiceContext,
      injected: Injected<TUses & TMap>
    ) => void | Promise<void>;
  }): void;
  /**
   * Adds a background loop needing only the module's ambient set. It starts
   * during activation without blocking activation, but its rejection is observed
   * and shutdown waits for it up to the remaining shared budget.
   */
  background(definition: {
    readonly id: string;
    readonly run: (
      context: HostedServiceContext,
      injected: Injected<TUses>
    ) => void | Promise<void>;
  }): void;
}

/** Records typed settings groups whose accessors become Application singletons. */
export interface SettingsCollection {
  /**
   * Registers a settings group, making its accessor injectable under
   * `definition.token`.
   */
  add<TSpecs extends SettingSpecs>(definition: SettingsDefinition<TSpecs>): void;
}

/**
 * Records file watchers whose event batches run as Operations. The Module's
 * RegistrationScope owns the watcher, while each callback gets its own
 * Operation ResourceScope and dependency resolver.
 *
 * The dependency-declaring overload is listed first: overload resolution takes
 * the first match, and the no-dependency shape would otherwise absorb the call.
 */
export interface FileWatcherCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Adds a watcher with declared dependencies. */
  add<TMap extends ServiceMap>(
    definition: FileWatcherOptions & {
      readonly id: string;
      readonly inject: TMap;
      readonly handle: (
        context: OperationContext,
        events: readonly FileWatcherEvent[],
        injected: Injected<TUses & TMap>
      ) => void | Promise<void>;
    }
  ): void;
  /** Adds a watcher needing only the module's ambient set. */
  add(
    definition: FileWatcherOptions & {
      readonly id: string;
      readonly handle: (
        context: OperationContext,
        events: readonly FileWatcherEvent[],
        injected: Injected<TUses>
      ) => void | Promise<void>;
    }
  ): void;
}

/**
 * Records editor watchers: what happens to editors and documents, collected
 * into batches that run as Operations. The Module's RegistrationScope owns the
 * subscriptions, while each batch gets its own Operation ResourceScope and
 * dependency resolver.
 *
 * This is for reacting once things have settled: a preview that follows the
 * text, a status item that follows the selection, an index that follows saves.
 * A listener that has to see every event as it happens, or that should live
 * only as long as something the extension opened, subscribes on `Editors`.
 *
 * A batch holds each kind of event once per document, in the order things
 * last happened, and a change of the active editor once. A handler usually
 * reads what is true now, from the batch or from `context.editors`, rather
 * than replaying the batch.
 *
 * The handler's batch is typed by the kinds listed in `events`: a watcher of
 * `['change', 'save']` is handed entries that all have a `document`, and only
 * one that also listed `'active'` or `'selection'` has to ask for the `type`.
 *
 * The dependency-declaring overload is listed first: overload resolution takes
 * the first match, and the no-dependency shape would otherwise absorb the call.
 *
 * @example
 * ```ts
 * module.editorWatchers.add({
 *   id: 'preview.follow',
 *   events: ['active', 'change'],
 *   languages: ['markdown'],
 *   debounceDelay: 300,
 *   inject: { preview: Preview },
 *   handle: (context, _events, { preview }) => preview.render(context.editors.active),
 * });
 * ```
 */
export interface EditorWatcherCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Adds a watcher with declared dependencies. */
  add<const TEvents extends readonly EditorWatcherEventType[], TMap extends ServiceMap>(
    definition: EditorWatcherOptions & {
      readonly id: string;
      readonly events: TEvents;
      readonly inject: TMap;
      readonly handle: (
        context: OperationContext,
        events: readonly Extract<EditorWatcherEvent, { readonly type: TEvents[number] }>[],
        injected: Injected<TUses & TMap>
      ) => void | Promise<void>;
    }
  ): void;
  /** Adds a watcher needing only the module's ambient set. */
  add<const TEvents extends readonly EditorWatcherEventType[]>(
    definition: EditorWatcherOptions & {
      readonly id: string;
      readonly events: TEvents;
      readonly handle: (
        context: OperationContext,
        events: readonly Extract<EditorWatcherEvent, { readonly type: TEvents[number] }>[],
        injected: Injected<TUses>
      ) => void | Promise<void>;
    }
  ): void;
}

/** Moving rows within a declared tree, or between trees sharing a mime type. */
export interface InjectedTreeDragAndDrop<T, TInjected> {
  /** Carries the dragged ids. Convention: `application/vnd.code.tree.<viewid>`. */
  readonly mimeType: string;
  /**
   * Called after a drop with the **ids** of the dragged rows, because ids are
   * what reliably survive the drag's serialisation. `target` is the row they
   * were dropped on, or `undefined` below the last one. Redrawing is the
   * handler's job.
   */
  onDrop(
    sourceIds: readonly string[],
    target: T | undefined,
    injected: TInjected
  ): void | Promise<void>;
}

/**
 * Records tree views created at activation. Declared dependencies are resolved
 * through the Application container and the provider is created once while the
 * Module binds, so disposable transient dependencies have Application lifetime.
 * The Module RegistrationScope owns the native view and also calls the
 * provider's synchronous `dispose` when the provider exposes one.
 *
 * There are two ways to add one. A view that is only filled in is described in
 * place, by its `id` and `resolveProvider`. A view the extension goes on using
 * is declared with `defineTreeView` first, and added with its provider; the
 * declaration's token then injects its controller.
 *
 * Both take a `TreeDataSource`, which a class that extends
 * `BaseTreeDataProvider` is. A value without `getTreeItem` and `getChildren`
 * fails activation, naming the view.
 *
 * The dependency-declaring overload is listed first: overload resolution
 * takes the first match, and the no-dependency shape would otherwise absorb
 * the call.
 */
export interface TreeViewCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Adds a declared tree view whose provider is built from declared dependencies. */
  add<T, TMap extends ServiceMap>(
    view: TreeViewDefinition<T>,
    registration: {
      readonly inject: TMap;
      /** What fills the view in. Resolved once, while the module binds. */
      readonly provider: (injected: Injected<TUses & TMap>) => TreeDataSource<NoInfer<T>>;
      /** Moving rows, with the same services the provider is given. */
      readonly dragAndDrop?: InjectedTreeDragAndDrop<NoInfer<T>, Injected<TUses & TMap>>;
    }
  ): void;
  /** Adds a declared tree view whose provider needs only the module's ambient set. */
  add<T>(
    view: TreeViewDefinition<T>,
    registration: {
      /** What fills the view in. Resolved once, while the module binds. */
      readonly provider: (injected: Injected<TUses>) => TreeDataSource<NoInfer<T>>;
      /** Moving rows, with the module's ambient services. */
      readonly dragAndDrop?: InjectedTreeDragAndDrop<NoInfer<T>, Injected<TUses>>;
    }
  ): void;
  /** Adds a tree view whose provider is built from declared dependencies. */
  add<TMap extends ServiceMap>(definition: {
    readonly id: string;
    readonly inject: TMap;
    readonly resolveProvider: (injected: Injected<TUses & TMap>) => unknown;
    /** Static view options or a factory bound to the same services as the provider. */
    readonly options?:
      TreeViewOptionsLike | ((injected: Injected<TUses & TMap>) => TreeViewOptionsLike);
  }): void;
  /** Adds a tree view whose provider needs only the module's ambient set. */
  add(definition: {
    readonly id: string;
    readonly resolveProvider: (injected: Injected<TUses>) => unknown;
    /** Static view options or a factory bound to the module's ambient services. */
    readonly options?: TreeViewOptionsLike | ((injected: Injected<TUses>) => TreeViewOptionsLike);
  }): void;
}

/**
 * Records webview views contributed in `package.json`, where the entry of each
 * has `"type": "webview"`. VS Code makes a tree view of one that does not.
 *
 * The registration happens at activation; the callback runs when the user first
 * reveals or recreates the view, which is when VS Code asks for its content.
 * Declared dependencies are resolved once through the Application container
 * during Module binding and reused by each resolve callback. A disposable
 * transient dependency is therefore Application-owned, not per-view; create
 * per-view state inside `resolve`.
 *
 * There are two ways to add a view. One that is only filled in is described in
 * place, by its `id` and `resolve`. One the extension goes on using, or one whose
 * messages have a `protocol`, is declared with `defineWebviewView` first, and added
 * with its `resolve`; the declaration's token then injects its controller.
 *
 * The view and the panel arrive as {@link ManagedWebview} and
 * {@link ManagedWebviewPanel}. To have `rpc` checked against a schema, give the
 * parameter its type: `resolve: (view: ManagedWebview<SidebarSchema>) => …`. A
 * declared view has the schema of its declaration, and a panel with a `protocol`
 * that of the protocol, which also checks what the page sends.
 *
 * The dependency-declaring overload is listed first: overload resolution takes
 * the first match, and the no-dependency shape would otherwise absorb the call.
 */
export interface WebviewCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Adds a declared view filled in from declared dependencies. */
  addView<S extends WebviewRpcSchema, TMap extends ServiceMap>(
    view: WebviewViewDefinition<S>,
    registration: {
      readonly inject: TMap;
      /** Fills the view in, each time VS Code asks for its content. */
      readonly resolve: (
        content: ManagedWebview<NoInfer<S>>,
        injected: Injected<TUses & TMap>,
        context: WebviewViewResolveContext<WebviewSavedState<NoInfer<S>>>
      ) => void | Promise<void>;
    }
  ): void;
  /** Adds a declared view that needs only the module's ambient set. */
  addView<S extends WebviewRpcSchema>(
    view: WebviewViewDefinition<S>,
    registration: {
      /** Fills the view in, each time VS Code asks for its content. */
      readonly resolve: (
        content: ManagedWebview<NoInfer<S>>,
        injected: Injected<TUses>,
        context: WebviewViewResolveContext<WebviewSavedState<NoInfer<S>>>
      ) => void | Promise<void>;
    }
  ): void;
  /** Adds a view filled in from declared dependencies. */
  addView<TMap extends ServiceMap, TView = ManagedWebview>(definition: {
    readonly id: string;
    readonly inject: TMap;
    readonly resolve: (
      view: TView,
      injected: Injected<TUses & TMap>,
      context: WebviewViewResolveContext
    ) => void | Promise<void>;
    readonly options?: WebviewViewRequest;
  }): void;
  /** Adds a view that needs only the module's ambient set. */
  addView<TView = ManagedWebview>(definition: {
    readonly id: string;
    readonly resolve: (
      view: TView,
      injected: Injected<TUses>,
      context: WebviewViewResolveContext
    ) => void | Promise<void>;
    readonly options?: WebviewViewRequest;
  }): void;

  /**
   * Restores a panel of `viewType` whose messages have a `protocol`, the one that
   * `openPanel` was given. It says what the types of the messages are, and checks
   * what the page sends and the `state` that it saved, which may be from an earlier
   * version of the extension. A `state` that fails its check is `undefined`.
   *
   * All that is said of a panel without a protocol goes for this one too.
   */
  restorePanel<
    S extends WebviewRpcSchema,
    TMap extends ServiceMap = Record<never, never>,
  >(definition: {
    readonly viewType: string;
    readonly protocol: WebviewProtocol<S>;
    readonly inject?: TMap;
    readonly restore: (
      panel: ManagedWebviewPanel<NoInfer<S>>,
      state: WebviewSavedState<NoInfer<S>>,
      injected: Injected<TUses & TMap>
    ) => void | Promise<void>;
    readonly options?: WebviewContentOptions;
  }): void;
  /**
   * Restores a panel of `viewType` when a window reopens with one still in its
   * tab layout. Without this the tab is discarded on reload. Dependencies are
   * resolved once through the Application container during Module binding and
   * reused for each restoration.
   *
   * VS Code starts the extension for such a panel when `activationEvents` in
   * `package.json` has `onWebviewPanel:` and the `viewType`. Nothing derives
   * that one, and until something else starts the extension the panel is empty.
   *
   * VS Code saves what the content was allowed to do and load, and gives it back
   * with the panel. An earlier version of the extension may have opened that one,
   * with what it needed then. `options` replaces what was saved: hand it what
   * `openPanel` is given.
   */
  restorePanel<
    TMap extends ServiceMap,
    TPanel = ManagedWebviewPanel,
    TState = unknown,
  >(definition: {
    readonly viewType: string;
    readonly inject: TMap;
    readonly restore: (
      panel: TPanel,
      state: TState,
      injected: Injected<TUses & TMap>
    ) => void | Promise<void>;
    readonly options?: WebviewContentOptions;
  }): void;
  /** Restores a panel needing only the module's ambient set. */
  restorePanel<TPanel = ManagedWebviewPanel, TState = unknown>(definition: {
    readonly viewType: string;
    readonly restore: (
      panel: TPanel,
      state: TState,
      injected: Injected<TUses>
    ) => void | Promise<void>;
    readonly options?: WebviewContentOptions;
  }): void;
}

/** Records status bar items created at activation, with injectable controllers. */
export interface StatusBarCollection {
  add(definition: StatusBarItemDefinition): void;
}

/** Records language status items created at activation, with injectable controllers. */
export interface LanguageStatusCollection {
  add(definition: LanguageStatusItemDefinition): void;
}

/** Records typed storage definitions, making their accessors injectable. */
export interface StorageCollection {
  add<T>(definition: StorageDefinition<T>): void;
}

/** Records typed secret definitions, making their accessors injectable. */
export interface SecretCollection {
  add<T>(definition: SecretDefinition<T>): void;
}

/**
 * Records VS Code APIs the framework has no model for. The callback receives
 * the Module scopes needed to participate in ownership and activation rollback;
 * see `RawRegistrationDefinition`.
 */
export interface RawRegistrationCollection<TUses extends ServiceMap = Record<never, never>> {
  /** Registers with declared dependencies. */
  register<TMap extends ServiceMap>(definition: {
    readonly id: string;
    readonly inject: TMap;
    readonly bind: (context: RawRegistrationContext, injected: Injected<TUses & TMap>) => undefined;
  }): void;
  /** Registers with only the module's ambient set. */
  register(definition: {
    readonly id: string;
    readonly bind: (context: RawRegistrationContext, injected: Injected<TUses>) => undefined;
  }): void;
}

/**
 * The builder handed to a {@link defineModule} callback.
 *
 * `TUses` is the module's ambient set — see {@link DefineModuleOptions.uses}.
 * It is merged into commands, hosted services, watchers, views and raw
 * registrations, so callbacks that share a few services declare them once.
 *
 * `services` is deliberately not ambient: a service's dependencies *are* the
 * architecture, preflight validates them as a graph, and an ambient entry could
 * both hide a dependency and make a service depend on itself.
 */
export interface ModuleBuilder<TUses extends ServiceMap = Record<never, never>> {
  readonly services: ServiceCollection;
  readonly commands: CommandCollection<TUses>;
  readonly hostedServices: HostedServiceCollection<TUses>;
  readonly settings: SettingsCollection;
  readonly storage: StorageCollection;
  readonly secrets: SecretCollection;
  readonly fileWatchers: FileWatcherCollection<TUses>;
  readonly editorWatchers: EditorWatcherCollection<TUses>;
  readonly statusBar: StatusBarCollection;
  readonly languageStatus: LanguageStatusCollection;
  readonly treeViews: TreeViewCollection<TUses>;
  readonly webviews: WebviewCollection<TUses>;
  readonly raw: RawRegistrationCollection<TUses>;
}

/** Options for {@link defineModule}. */
export interface DefineModuleOptions<TUses extends ServiceMap = Record<never, never>> {
  /**
   * Services merged into commands, hosted services, watchers, views and raw
   * registrations in this Module.
   *
   * A module's handlers usually work with the same few things — a notifier, the
   * settings accessor, the display language. Declaring them per handler means
   * repeating the same map dozens of times, and the usual way out is to build
   * one god-object service that bundles them, which hides the real
   * dependencies behind a token that means nothing.
   *
   * Declared here they are still explicit, still typed and still checked by
   * preflight; they are just declared once. A handler's own `inject` is merged
   * on top, and a name in both is rejected at definition time rather than
   * silently shadowed.
   *
   * @example
   * ```ts
   * const projects = defineModule(
   *   'projects',
   *   { uses: { notify: Notifications, l10n: Localization } },
   *   (module) => {
   *     module.commands.handle(Refresh, (context, _args, { notify, l10n }) => {
   *       notify.info(l10n.t('Refreshing'), { wait: false });
   *     });
   *   }
   * );
   * ```
   */
  readonly uses?: TUses;
  /**
   * Which hosts this Module can run in. A declared hard incompatibility is
   * enforced by runtime preflight; a positive compatibility claim remains
   * metadata and does not replace bundle validation or host tests.
   *
   * @defaultValue 'unspecified'
   */
  readonly compatibility?: ModuleCompatibility;
  /** What the module needs from the host to work at all. Checked at activation. */
  readonly requires?: ModuleRequirements;
  /**
   * Where this module was declared, for diagnostics.
   *
   * A label rather than a required file path: production bundles should not be
   * forced to carry source locations.
   */
  readonly source?: string;
}

/**
 * A Module declaration whose framework-owned structure is frozen, ready to be
 * compiled into an Application plan. Callback functions and deliberately
 * opaque nested application objects retain their identity. No service instance
 * or platform registration exists until activation.
 *
 * To a consumer this is a handle: `defineModule` produces it, `defineExtension`
 * consumes it. The registration records it carries are the framework's own
 * and not a public contract — `describePlan`, on the compiled application, is
 * the readable form.
 */
export interface ModuleDefinition {
  readonly id: string;
  /** @internal Ambient bindings, retained so tooling can explain their origin. */
  readonly uses?: ServiceMap;
  /** @internal */
  readonly services: readonly ServiceDescriptor[];
  /** @internal */
  readonly commands: readonly CommandDefinition[];
  /** @internal */
  readonly textEditorCommands: readonly TextEditorCommandDefinition[];
  /** @internal */
  readonly hostedServices: readonly HostedServiceDefinition[];
  /** @internal */
  readonly settings: readonly SettingsRegistration[];
  /** @internal */
  readonly storage: readonly StorageRegistration[];
  /** @internal */
  readonly secrets: readonly SecretRegistration[];
  /** @internal */
  readonly fileWatchers: readonly FileWatcherDefinition[];
  /** @internal */
  readonly editorWatchers: readonly EditorWatcherDefinition[];
  /** @internal */
  readonly statusBarItems: readonly StatusBarItemDefinition[];
  /** @internal */
  readonly languageStatusItems: readonly LanguageStatusItemDefinition[];
  /** @internal */
  readonly treeViews: readonly TreeViewRegistration[];
  /** @internal */
  readonly webviewViews: readonly WebviewViewRegistration[];
  /** @internal */
  readonly webviewSerializers: readonly WebviewPanelSerializerDefinition[];
  /** @internal */
  readonly rawRegistrations: readonly RawRegistrationDefinition[];
  /** Declared host compatibility. */
  readonly compatibility: ModuleCompatibility;
  /** Declared host requirements. */
  readonly requires: ModuleRequirements;
  /** Optional diagnostic label for where this module came from. */
  readonly source: string | undefined;
}

/** Shape shared by both registration flavours, before normalisation. */
interface RawRegistration {
  readonly inject?: ServiceMap;
  readonly whileRunning?: unknown;
  readonly create?: (injected: Readonly<Record<string, unknown>>) => unknown;
  readonly execute?: (
    context: OperationContext,
    args: readonly unknown[],
    injected: Readonly<Record<string, unknown>>
  ) => unknown;
}

const EMPTY_MAP: ServiceMap = Object.freeze({});

/**
 * Throws unless a value is a service token: something with an `id`, and without
 * a `token` of its own.
 *
 * The types refuse a declaration in the place of its token, and plain JavaScript
 * lets it through. Preflight would say that nothing registers it, which is not
 * what has to be put right.
 *
 * @param what - The start of the sentence, up to "is a declaration"
 */
function assertToken(value: unknown, what: string): void {
  const { id, token } = (value ?? {}) as { readonly id?: unknown; readonly token?: unknown };
  if (token !== undefined) {
    throw new TypeError(`${what} is a declaration. Inject its token instead: add \`.token\`.`);
  }
  if (typeof id !== 'string') {
    throw new TypeError(
      `${what} is not a service token. Inject the one that the service is registered under.`
    );
  }
}

/**
 * Snapshots a declared map of tokens. Preflight resolves these tokens, so the
 * set it validated must be the set the host resolves — the caller's object is
 * copied rather than referenced.
 *
 * @param describe - Words an error about the token under the given name
 */
export function snapshotTokens(
  tokens: ServiceMap | undefined,
  describe: (name: string) => string
): ServiceMap {
  if (tokens === undefined) {
    return EMPTY_MAP;
  }
  for (const [name, token] of Object.entries(tokens)) {
    const what = describe(name);
    assertToken(declared(token, what), what);
  }
  return Object.freeze({ ...tokens });
}

/**
 * Merges the module's ambient set under a handler's own `inject`.
 *
 * A name declared in both is rejected here rather than resolved by precedence:
 * `defineModule` runs at import time, so this fails before VS Code is touched,
 * and silently shadowing a module-wide service with a local one is the kind of
 * mistake that only shows up as the wrong object at runtime.
 */
function withAmbient(
  ambient: ServiceMap,
  inject: ServiceMap | undefined,
  owner: string,
  moduleId: string
): ServiceMap {
  if (inject === undefined) {
    return ambient;
  }
  const own = snapshotTokens(
    inject,
    (name) => `${owner} in module "${moduleId}" injects "${name}", which`
  );
  const clashes = Object.keys(inject).filter((name) => name in ambient);
  if (clashes.length > 0) {
    throw new TypeError(
      `${owner} in module "${moduleId}" injects ${clashes.map((name) => `"${name}"`).join(', ')}, ` +
        'which the module already declares in `uses`. Rename one of them.'
    );
  }
  return Object.freeze({ ...ambient, ...own });
}

/**
 * Declares a module.
 *
 * This is a definition-phase callback: keep it to builder calls rather than
 * touching `vscode`, performing I/O, starting timers or creating service
 * instances. Those side effects are outside the framework lifecycle and Test
 * Host guarantees. A thenable return is rejected at runtime because TypeScript
 * accepts an async function wherever a `void` callback is expected.
 *
 * @throws {TypeError} when no configure callback is supplied, a service or
 * command registration lacks its required callback, an editor watcher lists no
 * events, a local `inject` name duplicates one from `uses`, or a declaration is
 * `undefined`, which files that import each other produce.
 * @throws {AsyncCallbackError} when `configure` returns a thenable. No
 * `ModuleDefinition` is returned in either case.
 *
 * @example
 * ```ts
 * export const projectsModule = defineModule('projects', (module) => {
 *   module.services.singleton(ProjectRepository, {
 *     inject: { clock: Clock },
 *     create: ({ clock }) => new DefaultProjectRepository(clock),
 *   });
 *
 *   module.commands.handle(RefreshProjects, {
 *     inject: { repository: ProjectRepository },
 *     execute: (context, [options], { repository }) =>
 *       repository.refresh(options, context.signal),
 *   });
 * });
 * ```
 *
 * Options may come before or after the callback. This order — options second —
 * is the one to use when there are any: with them last the call wraps, and the
 * whole module body gains a level of indentation for the sake of one word.
 *
 * @group Declarations
 */
export function defineModule<TUses extends ServiceMap = Record<never, never>>(
  id: string,
  options: DefineModuleOptions<TUses>,
  configure: (module: ModuleBuilder<TUses>) => undefined
): ModuleDefinition;
/**
 * Defines a module with no options, or with them trailing the callback.
 *
 * Prefer this form when there are no options: the id and the callback on one
 * line is the shortest thing that says what the module is.
 */
export function defineModule<TUses extends ServiceMap = Record<never, never>>(
  id: string,
  configure: (module: ModuleBuilder<TUses>) => undefined,
  options?: DefineModuleOptions<TUses>
): ModuleDefinition;
export function defineModule<TUses extends ServiceMap = Record<never, never>>(
  id: string,
  second: ((module: ModuleBuilder<TUses>) => undefined) | DefineModuleOptions<TUses>,
  third?: DefineModuleOptions<TUses> | ((module: ModuleBuilder<TUses>) => undefined)
): ModuleDefinition {
  const configure = (typeof second === 'function' ? second : third) as (
    module: ModuleBuilder<TUses>
  ) => undefined;
  const options = ((typeof second === 'function' ? third : second) ??
    {}) as DefineModuleOptions<TUses>;
  if (typeof configure !== 'function') {
    throw new TypeError(`Module "${id}" was defined without a configure callback.`);
  }
  // Snapshotted like every other declared map: preflight validates this exact
  // set, so the caller's object must not be able to change underneath it.
  const ambient = snapshotTokens(
    options.uses,
    (name) => `Module "${id}" lists "${name}" in \`uses\`, which`
  );

  const services: ServiceDescriptor[] = [];
  const commands: CommandDefinition[] = [];
  const textEditorCommands: TextEditorCommandDefinition[] = [];
  const hostedServices: HostedServiceDefinition[] = [];
  const settings: SettingsRegistration[] = [];
  const storage: StorageRegistration[] = [];
  const secrets: SecretRegistration[] = [];
  const fileWatchers: FileWatcherDefinition[] = [];
  const editorWatchers: EditorWatcherDefinition[] = [];
  const statusBarItems: StatusBarItemDefinition[] = [];
  const languageStatusItems: LanguageStatusItemDefinition[] = [];
  const treeViews: TreeViewRegistration[] = [];
  const webviewViews: WebviewViewRegistration[] = [];
  const webviewSerializers: WebviewPanelSerializerDefinition[] = [];
  const rawRegistrations: RawRegistrationDefinition[] = [];

  /** Records a definition that some other file declares. */
  const record = <T>(list: T[], definition: T, kind: string): void => {
    list.push(declared(definition, `A ${kind} added to module "${id}"`));
  };

  const addService = (
    token: ServiceToken<unknown>,
    lifetime: ServiceLifetime,
    second: unknown
  ): void => {
    declared(token, `The token of a service in module "${id}"`);
    declared(second, `The factory of service "${token.id}" in module "${id}"`);
    if (typeof second === 'function') {
      services.push({
        token,
        lifetime,
        dependencies: EMPTY_MAP,
        create: second as () => unknown,
        moduleId: id,
      });
      return;
    }
    const registration = second as RawRegistration;
    const create = registration.create;
    if (create === undefined) {
      throw new TypeError(`Service "${token.id}" in module "${id}" has no create function.`);
    }
    services.push({
      token,
      lifetime,
      dependencies: snapshotTokens(
        registration.inject,
        (name) => `Service "${token.id}" in module "${id}" injects "${name}", which`
      ),
      create,
      moduleId: id,
    });
  };

  const checkHandled = (
    contract: CommandContract<readonly unknown[], unknown>,
    handler: unknown,
    kind: string
  ): void => {
    declared(contract, `A ${kind} contract handled in module "${id}"`);
    declared(handler, `The handler of ${kind} "${contract.descriptor.id}" in module "${id}"`);
  };

  const builder: ModuleBuilder = {
    services: {
      singleton(token: ServiceToken<unknown>, second: unknown): void {
        addService(token, ServiceLifetime.Singleton, second);
      },
      transient(token: ServiceToken<unknown>, second: unknown): void {
        addService(token, ServiceLifetime.Transient, second);
      },
    },

    commands: {
      handle(contract: CommandContract<readonly unknown[], unknown>, second: unknown): void {
        checkHandled(contract, second, 'command');
        if (typeof second === 'function') {
          const execute = second as (
            context: OperationContext,
            args: readonly unknown[],
            injected: Readonly<Record<string, unknown>>
          ) => unknown;
          commands.push({
            contract,
            // Not empty: a handler that declares no `inject` of its own still
            // receives the module's ambient set, which is the whole point.
            dependencies: ambient,
            execute: (context, args, injected) => execute(context, args, injected),
            moduleId: id,
          });
          return;
        }
        const registration = second as RawRegistration;
        const execute = registration.execute;
        if (execute === undefined) {
          throw new TypeError(
            `Command "${contract.descriptor.id}" in module "${id}" has no execute function.`
          );
        }
        const { whileRunning } = registration;
        if (whileRunning !== undefined && !isWhileRunning(whileRunning)) {
          throw new TypeError(
            `Command "${contract.descriptor.id}" in module "${id}" has ` +
              `${JSON.stringify(whileRunning)} as \`whileRunning\`, ` +
              'which is none of "join", "restart" and "queue".'
          );
        }
        commands.push({
          contract,
          dependencies: withAmbient(
            ambient,
            registration.inject,
            `Command "${contract.descriptor.id}"`,
            id
          ),
          ...(whileRunning === undefined ? {} : { whileRunning }),
          execute,
          moduleId: id,
        });
      },

      handleTextEditor(
        contract: CommandContract<readonly unknown[], unknown>,
        second: unknown
      ): void {
        checkHandled(contract, second, 'text editor command');
        if (typeof second === 'function') {
          const execute = second as (
            context: OperationContext,
            editor: unknown,
            args: readonly unknown[],
            injected: Readonly<Record<string, unknown>>
          ) => unknown;
          textEditorCommands.push({
            contract,
            dependencies: ambient,
            execute: (context, editor, args, injected) => execute(context, editor, args, injected),
            moduleId: id,
          });
          return;
        }
        const registration = second as {
          inject?: ServiceMap;
          execute?: (
            context: OperationContext,
            editor: unknown,
            args: readonly unknown[],
            injected: Readonly<Record<string, unknown>>
          ) => unknown;
        };
        const execute = registration.execute;
        if (execute === undefined) {
          throw new TypeError(
            `Text editor command "${contract.descriptor.id}" in module "${id}" has no execute function.`
          );
        }
        textEditorCommands.push({
          contract,
          dependencies: withAmbient(
            ambient,
            registration.inject,
            `Text editor command "${contract.descriptor.id}"`,
            id
          ),
          execute,
          moduleId: id,
        });
      },
    },

    hostedServices: {
      add(definition: { id: string; inject?: ServiceMap; start?: unknown; stop?: unknown }): void {
        hostedServices.push({
          id: definition.id,
          dependencies: withAmbient(
            ambient,
            definition.inject,
            `Hosted service "${definition.id}"`,
            id
          ),
          ...(definition.start === undefined
            ? {}
            : {
                start: definition.start as NonNullable<HostedServiceDefinition['start']>,
              }),
          ...(definition.stop === undefined
            ? {}
            : { stop: definition.stop as NonNullable<HostedServiceDefinition['stop']> }),
          moduleId: id,
        });
      },
      background(definition: { id: string; inject?: ServiceMap; run: unknown }): void {
        hostedServices.push({
          id: definition.id,
          dependencies: withAmbient(
            ambient,
            definition.inject,
            `Hosted service "${definition.id}"`,
            id
          ),
          run: definition.run as NonNullable<HostedServiceDefinition['run']>,
          moduleId: id,
        });
      },
    },

    settings: {
      add<TSpecs extends SettingSpecs>(definition: SettingsDefinition<TSpecs>): void {
        record<SettingsRegistration>(settings, definition, 'settings definition');
      },
    },

    storage: {
      add<T>(definition: StorageDefinition<T>): void {
        declared(definition, `A storage definition added to module "${id}"`);
        storage.push({
          key: definition.key,
          scope: definition.scope,
          syncable: definition.syncable,
          token: definition.token,
          options: definition,
        });
      },
    },

    secrets: {
      add<T>(definition: SecretDefinition<T>): void {
        declared(definition, `A secret definition added to module "${id}"`);
        secrets.push({
          key: definition.key,
          schema: definition.schema,
          token: definition.token,
        });
      },
    },

    fileWatchers: {
      add(
        definition: FileWatcherOptions & {
          id: string;
          inject?: ServiceMap;
          handle: unknown;
        }
      ): void {
        const { id: watcherId, inject, handle, ...watcherOptions } = definition;
        fileWatchers.push({
          ...watcherOptions,
          // The lists decide what is watched and what is filtered out, so they
          // are snapshotted rather than referenced.
          patterns: frozenIfArray(watcherOptions.patterns),
          ...(watcherOptions.events === undefined
            ? {}
            : { events: frozenIfArray(watcherOptions.events) }),
          ...(watcherOptions.ignorePatterns === undefined
            ? {}
            : { ignorePatterns: frozenIfArray(watcherOptions.ignorePatterns) }),
          id: watcherId,
          dependencies: withAmbient(ambient, inject, `File watcher "${definition.id}"`, id),
          handle: handle as FileWatcherDefinition['handle'],
          moduleId: id,
        });
      },
    },

    editorWatchers: {
      add(
        definition: EditorWatcherOptions & {
          id: string;
          inject?: ServiceMap;
          handle: unknown;
        }
      ): void {
        const { id: watcherId, inject, handle, ...watcherOptions } = definition;
        if (watcherOptions.events.length === 0) {
          // It would bind, subscribe to nothing and never run: a mistake that
          // is cheaper to hear about here than to notice by its silence.
          throw new TypeError(
            `Editor watcher "${watcherId}" in module "${id}" lists no events, so it would never run.`
          );
        }
        editorWatchers.push({
          ...watcherOptions,
          // The lists decide what is collected and what is filtered out, so
          // they are snapshotted rather than referenced.
          events: frozenIfArray(watcherOptions.events),
          ...(watcherOptions.languages === undefined
            ? {}
            : { languages: frozenIfArray(watcherOptions.languages) }),
          id: watcherId,
          dependencies: withAmbient(ambient, inject, `Editor watcher "${definition.id}"`, id),
          handle: handle as EditorWatcherDefinition['handle'],
          moduleId: id,
        });
      },
    },

    statusBar: {
      add(definition: StatusBarItemDefinition): void {
        record(statusBarItems, definition, 'status bar item');
      },
    },

    languageStatus: {
      add(definition: LanguageStatusItemDefinition): void {
        record(languageStatusItems, definition, 'language status item');
      },
    },

    treeViews: {
      add(
        first: TreeViewDefinition<unknown> | InlineTreeView,
        registration?: DeclaredTreeView
      ): void {
        declared(first, `A tree view added to module "${id}"`);
        // A declaration is known by its token, not by a second argument, so
        // that one added without its provider is told so.
        if ('token' in first) {
          treeViews.push(declaredTreeView(first, registration, ambient, id));
          return;
        }
        const definition = first;
        treeViews.push({
          id: definition.id,
          dependencies: withAmbient(ambient, definition.inject, `Tree view "${definition.id}"`, id),
          resolveProvider: definition.resolveProvider,
          options: frozenCopy(
            typeof definition.options === 'function' ? {} : (definition.options ?? {})
          ),
          ...(typeof definition.options === 'function'
            ? { resolveOptions: definition.options }
            : {}),
          moduleId: id,
        });
      },
    },

    webviews: {
      addView(
        first: WebviewViewDefinition | InlineWebviewView,
        registration?: DeclaredWebviewView
      ): void {
        declared(first, `A webview view added to module "${id}"`);
        // Known by its token, as a declared tree view is.
        if ('token' in first) {
          webviewViews.push(declaredWebviewView(first, registration, ambient, id));
          return;
        }
        const definition = first;
        webviewViews.push({
          id: definition.id,
          dependencies: withAmbient(
            ambient,
            definition.inject,
            `Webview view "${definition.id}"`,
            id
          ),
          resolve: definition.resolve as WebviewViewRegistration['resolve'],
          options: sealedContentOptions(definition.options ?? {}),
          moduleId: id,
        });
      },

      restorePanel(definition: {
        viewType: string;
        inject?: ServiceMap;
        restore: (
          panel: never,
          state: never,
          injected: Readonly<Record<string, unknown>>
        ) => unknown;
        options?: WebviewContentOptions;
        protocol?: WebviewProtocol;
      }): void {
        webviewSerializers.push({
          viewType: definition.viewType,
          dependencies: withAmbient(
            ambient,
            definition.inject,
            `Webview restorer "${definition.viewType}"`,
            id
          ),
          restore: definition.restore as WebviewPanelSerializerDefinition['restore'],
          ...(definition.options === undefined
            ? {}
            : { options: sealedContentOptions(definition.options) }),
          ...(definition.protocol === undefined ? {} : { protocol: definition.protocol }),
          moduleId: id,
        });
      },
    },

    raw: {
      register(definition: { id: string; inject?: ServiceMap; bind: unknown }): void {
        rawRegistrations.push({
          id: definition.id,
          dependencies: withAmbient(
            ambient,
            definition.inject,
            `Raw registration "${definition.id}"`,
            id
          ),
          bind: definition.bind as RawRegistrationDefinition['bind'],
          moduleId: id,
        });
      },
    },
  };

  // The builder treats injected services as an opaque record. withAmbient
  // populates it at runtime, so only this boundary needs the typed builder.
  const result: unknown = configure(builder as unknown as ModuleBuilder<TUses>);
  if (isThenable(result)) {
    claimRejection(result);
    throw new AsyncCallbackError('module configure callback', id);
  }

  return Object.freeze({
    id,
    uses: ambient,
    services: sealAll(services),
    commands: sealAll(commands),
    textEditorCommands: sealAll(textEditorCommands),
    hostedServices: sealAll(hostedServices),
    settings: sealAll(settings),
    storage: sealAll(storage),
    secrets: sealAll(secrets),
    fileWatchers: sealAll(fileWatchers),
    editorWatchers: sealAll(editorWatchers),
    statusBarItems: sealAll(statusBarItems),
    languageStatusItems: sealAll(languageStatusItems),
    treeViews: sealAll(treeViews),
    webviewViews: sealAll(webviewViews),
    webviewSerializers: sealAll(webviewSerializers),
    rawRegistrations: sealAll(rawRegistrations),
    compatibility: options.compatibility ?? 'unspecified',
    requires: Object.freeze({ ...options.requires }),
    source: options.source,
  });
}

/** A tree view described in place, before normalisation. */
interface InlineTreeView {
  readonly id: string;
  readonly inject?: ServiceMap;
  readonly resolveProvider: (injected: Readonly<Record<string, unknown>>) => unknown;
  readonly options?: TreeViewOptionsLike | NonNullable<TreeViewRegistration['resolveOptions']>;
}

/** What a declared tree view is added with, before normalisation. */
interface DeclaredTreeView {
  readonly inject?: ServiceMap;
  readonly provider?: (injected: Readonly<Record<string, unknown>>) => unknown;
  readonly dragAndDrop?: InjectedTreeDragAndDrop<unknown, Readonly<Record<string, unknown>>>;
}

/** The registration of a view declared with `defineTreeView`. */
function declaredTreeView(
  view: TreeViewDefinition<unknown>,
  registration: DeclaredTreeView | undefined,
  ambient: ServiceMap,
  moduleId: string
): TreeViewRegistration {
  const provider = registration?.provider;
  if (provider === undefined) {
    throw new TypeError(`Tree view "${view.id}" in module "${moduleId}" has no provider.`);
  }
  const { id, token, ...options } = view;
  const dragAndDrop = registration?.dragAndDrop;
  return {
    id,
    token,
    dependencies: withAmbient(ambient, registration?.inject, `Tree view "${id}"`, moduleId),
    resolveProvider: provider,
    options: frozenCopy(options),
    ...(dragAndDrop === undefined
      ? {}
      : {
          resolveOptions: (injected) => ({
            ...options,
            dragAndDrop: {
              mimeType: dragAndDrop.mimeType,
              onDrop: (sourceIds, target) => dragAndDrop.onDrop(sourceIds, target, injected),
            },
          }),
        }),
    moduleId,
  };
}

/** A webview view described in place, before normalisation. */
interface InlineWebviewView {
  readonly id: string;
  readonly inject?: ServiceMap;
  readonly resolve: (
    view: never,
    injected: Readonly<Record<string, unknown>>,
    context: WebviewViewResolveContext
  ) => unknown;
  readonly options?: WebviewViewRequest;
}

/** What a declared webview view is added with, before normalisation. */
type DeclaredWebviewView = Partial<Pick<InlineWebviewView, 'inject' | 'resolve'>>;

/** The registration of a view declared with `defineWebviewView`. */
function declaredWebviewView(
  view: WebviewViewDefinition,
  registration: DeclaredWebviewView | undefined,
  ambient: ServiceMap,
  moduleId: string
): WebviewViewRegistration {
  const resolve = registration?.resolve;
  if (resolve === undefined) {
    throw new TypeError(`Webview view "${view.id}" in module "${moduleId}" has no resolve.`);
  }
  const { id, token, protocol, ...options } = view;
  return {
    id,
    token,
    ...(protocol === undefined ? {} : { protocol }),
    dependencies: withAmbient(ambient, registration?.inject, `Webview view "${id}"`, moduleId),
    resolve: resolve as WebviewViewRegistration['resolve'],
    options: frozenCopy(options),
    moduleId,
  };
}

/**
 * Freezes a registration list and every entry in it, including each entry's
 * dependency map.
 *
 * One place rather than thirteen push sites: preflight validates ids and
 * dependency tokens once, and everything it validated has to still be true
 * when the host binds. Entries are framework-built objects, so they are frozen
 * in place; the contracts, definitions and callbacks they carry were already
 * sealed by their own factories or are deliberately opaque.
 */
function sealAll<T extends object>(entries: readonly T[]): readonly T[] {
  for (const entry of entries) {
    // Read structurally: only some entry kinds declare dependencies, and a
    // weak-typed constraint would reject the ones that do not.
    const dependencies = (entry as { readonly dependencies?: ServiceMap }).dependencies;
    if (dependencies !== undefined) {
      Object.freeze(dependencies);
    }
    Object.freeze(entry);
  }
  return Object.freeze([...entries]);
}
