/**
 * Runtime composition root for a compiled extension application.
 *
 * The public construction pipeline is deliberately one-way:
 * `defineModule` records inert declarations, `compileApplication` validates and
 * freezes them, and this file binds the resulting `ApplicationPlan` to concrete
 * platform capabilities during `Application.activate`.
 *
 * Changes here must preserve three lifecycle invariants:
 *
 * - activation is transactional; a module is attached to the Application only
 *   after all of its registrations and resources bind successfully;
 * - shutdown closes synchronous ingress before awaiting asynchronous teardown;
 * - every created registration, resource, service and background task has one
 *   framework owner and reaches the same rollback/stop path.
 *
 * Keep platform-specific conversion in adapters. This composition root may
 * coordinate foundation and capability-layer abstractions, but it must not
 * import or expose the `vscode` module itself.
 */
import { bindCommands, createCommandExecutor } from '../commands/binder.js';
import type { CommandExecutor } from '../commands/binder.js';
import { delayWithSignal } from '../hosted-services/definition.js';
import type {
  HostedServiceContext,
  HostedServiceDefinition,
  HostedServiceStopContext,
} from '../hosted-services/definition.js';
import { AsyncCallbackError, PreflightError, ScopeCleanupError } from '../internal/errors.js';
import { claimRejection, isThenable } from '../internal/thenable.js';
import { startTimer } from '../internal/timer.js';
import type { TimerHandle } from '../internal/timer.js';
import { createApplicationHost } from '../hosting/application-host.js';
import type {
  ApplicationHost,
  HostDiagnostic,
  HostInspection,
} from '../hosting/application-host.js';
import { StopReason } from '../hosting/host-state.js';
import {
  CancellationReason,
  OperationCancelledError,
  combineAbortSignals,
  toAbortSignal,
} from '../operations/cancellation.js';
import { OperationKind } from '../operations/context.js';
import { runOperation } from '../operations/executor.js';
import type { StandardServices } from '../operations/executor.js';
import { Operations, createOperationsService } from '../operations/service.js';
import type { OperationsService } from '../operations/service.js';
import { createLogger, createNoopLogger } from '../logging/logger.js';
import { Log } from '../logging/token.js';
import type { LogSink, Logger } from '../logging/logger.js';
import type {
  ClipboardCapability,
  LogChannelCapability,
  CommandCapability,
  EnvironmentCapability,
  FileWatcherCapability,
  LanguageStatusCapability,
  NotificationCapability,
  ProgressCapability,
  EditorCapability,
  LocalizationCapability,
  TreeDataSource,
  WebviewCapability,
  QuickInputCapability,
  SecretsCapability,
  SettingsCapability,
  StatusBarCapability,
  StorageCapability,
  TreeViewCapability,
  WorkspaceCapability,
} from '../platform/ports.js';
import { createServiceContainer, resolveInjected } from '../services/container.js';
import type { ServiceContainer } from '../services/container.js';
import type { ServiceMap, ServiceToken } from '../services/token.js';
import { createResourceScope } from '../resources/resource-scope.js';
import type { ResourceScope } from '../resources/resource-scope.js';
import { ServiceLifetime } from '../services/descriptors.js';
import type { ServiceDescriptor } from '../services/descriptors.js';
import { createSettingsAccessor } from '../settings/accessor.js';
import { createSecretAccessor } from '../../capabilities/secrets/secrets.js';
import { createTypedStorage } from '../../capabilities/storage/typed-storage.js';
import { createManagedLanguageStatusItem } from '../../capabilities/ui/language-status.js';
import { Notifications, createNotifier } from '../../capabilities/ui/notifications.js';
import { Editors, createEditorService, toActiveEditor } from '../../capabilities/editor/editor.js';
import { createManagedEditorWatcher } from '../../capabilities/editor/editor-watcher.js';
import { Secrets, createSecretStore } from '../../capabilities/secrets/secrets.js';
import { StatusBar, createStatusBarService } from '../../capabilities/ui/status-bar-service.js';
import type { TreeViewRegistration } from '../../capabilities/views/definition.js';
import { createTreeViewController } from '../../capabilities/views/tree-view.js';
import type { TreeViewController } from '../../capabilities/views/tree-view.js';
import {
  Webviews,
  createWebviewService,
  managedPanel,
  trackWebviewSurfaces,
} from '../../capabilities/views/webview/host.js';
import type { WebviewPage } from '../../capabilities/views/webview/host.js';
import { checkedState } from '../../capabilities/views/webview/messages.js';
import { createWebviewViewController } from '../../capabilities/views/webview/view.js';
import type { WebviewViewController } from '../../capabilities/views/webview/view.js';
import { Localization, createLocalization } from '../../capabilities/l10n/localization.js';
import {
  QuickInput,
  createQuickInputService,
  quickInputUntil,
} from '../../capabilities/ui/quick-input-service.js';
import { createManagedStatusBarItem } from '../../capabilities/ui/statusbar.js';
import { Commands, createCommandsService } from '../../capabilities/commands/commands.js';
import { createManagedFileWatcher } from '../../capabilities/workspace/filewatcher.js';
import {
  FileWatchers,
  createFileWatcherService,
} from '../../capabilities/workspace/watch-service.js';
import { Workspace, createWorkspaceService } from '../../capabilities/workspace/workspace.js';
import { Clipboard, createClipboardService } from '../../capabilities/clipboard/clipboard.js';
import { LogChannel, createLogChannelService } from '../../capabilities/ui/log-channel.js';
import { PreflightSeverity, runtimePreflight } from './runtime-preflight.js';
import type { ApplicationPlan } from './plan.js';

/**
 * The part of `vscode.ExtensionContext` the framework touches.
 *
 * Declared structurally so the runtime core never imports `vscode`; a real
 * `ExtensionContext` satisfies it.
 */
export interface ExtensionHostContext {
  readonly subscriptions: { push(disposable: { dispose(): unknown }): void };
}

/**
 * Platform surfaces the Application binds to.
 *
 * Production supplies VS Code adapters and the Test Host supplies fakes with
 * the same contracts. Optional capabilities are demand-driven: omitting one is
 * valid until a declaration or resolved framework service actually needs it.
 */
interface ApplicationCapabilities {
  readonly commands: CommandCapability;
  /**
   * Supplies the host facts runtime preflight checks against. Required:
   * module compatibility, workspace-trust and workspace checks must not be
   * silently skippable from the public API. Tests use the fake from
   * `@kkdev92/vscode-ext-kit/testing`.
   */
  readonly environment: EnvironmentCapability;
  /** Required only when a module registers settings. */
  readonly settings?: SettingsCapability | undefined;
  /** Required only when a module registers storage. */
  readonly storage?: StorageCapability | undefined;
  /** Required only when a module registers secrets. */
  readonly secrets?: SecretsCapability | undefined;
  /** Required only when a module registers file watchers. */
  readonly fileWatchers?: FileWatcherCapability | undefined;
  /** Required only when something injects the {@link Notifications} service. */
  readonly notifications?: NotificationCapability | undefined;
  /** Enables `context.progress`. Absent means operations run headless. */
  readonly progress?: ProgressCapability | undefined;
  /** Required only when something injects the {@link QuickInput} surface. */
  readonly quickInput?: QuickInputCapability | undefined;
  /** Required only when something injects the {@link Localization} service. */
  readonly localization?: LocalizationCapability | undefined;
  /** Required only when something injects the {@link Editors} service. */
  readonly editors?: EditorCapability | undefined;
  /**
   * Required only when something injects {@link Webviews} or a module declares
   * a webview view.
   */
  readonly webviews?: WebviewCapability | undefined;
  /** Required only when a module registers status bar items. */
  readonly statusBar?: StatusBarCapability | undefined;
  /** Required only when a module registers language status items. */
  readonly languageStatus?: LanguageStatusCapability | undefined;
  /** Required only when a module registers tree views. */
  readonly treeViews?: TreeViewCapability | undefined;
  /** Required only when something injects the {@link Workspace} service. */
  readonly workspace?: WorkspaceCapability | undefined;
  /** Required only when something injects the {@link Clipboard} service. */
  readonly clipboard?: ClipboardCapability | undefined;
  /** Required only when something injects the {@link LogChannel} service. */
  readonly logChannel?: LogChannelCapability | undefined;
}

/** Options for composing an {@link Application} from a validated plan. */
export interface CreateApplicationOptions {
  /** Composition root overrides, applied after synthesizing framework services. */
  readonly overrides?: ReadonlyMap<ServiceToken<unknown>, ServiceDescriptor>;
  /** Immutable output of `compileApplication`; this function does not recompile it. */
  readonly plan: ApplicationPlan;
  /** Real adapters in production, or contract-compatible fakes under test. */
  readonly capabilities: ApplicationCapabilities;
  /** Receives log entries. Defaults to discarding them; sink failures are isolated. */
  readonly logSink?: LogSink | undefined;
  /** Receives lifecycle diagnostics. Observer failures never affect Application work. */
  readonly onDiagnostic?: ((diagnostic: HostDiagnostic) => void) | undefined;
  /**
   * What `activate` resolves to, for an extension that publishes an API.
   *
   * Built once, after every hosted service has started, and returned from
   * `activate` — which is the only ordering that can work, because the services
   * it is built from do not exist until the Application does.
   *
   * A declaration rather than a way to reach the container: the framework
   * resolves it, so nothing else gains the ability to pull an arbitrary service
   * out from outside the model.
   */
  readonly exports?:
    | {
        readonly inject: ServiceMap;
        readonly create: (injected: Readonly<Record<string, unknown>>) => unknown;
      }
    | undefined;
}

/**
 * What an Application still owns, as plain data.
 *
 * Extends the Host's view — scopes and state — with the work only the
 * Application knows about: which hosted services are up, and which operations
 * have not settled. Names and counts only.
 */
export interface ApplicationInspection extends HostInspection {
  /** Hosted services that started and have not stopped, in start order. */
  readonly hostedServices: readonly string[];
  /** Ids of operations that started and have not settled. */
  readonly operations: readonly string[];
  /** Background hosted-service loops still being tracked. */
  readonly backgroundTasks: number;
}

/**
 * A compiled plan wired to platform capabilities, ready for Extension Host
 * activation.
 *
 * One instance represents one Application lifetime and is not restartable after
 * it reaches a terminal Host state. `activate` and `deactivate` are the intended
 * extension entry-point calls; all framework cleanup flows through the Host.
 */
export interface Application {
  /** The authoritative Application lifecycle and ownership boundary. */
  readonly host: ApplicationHost;
  /** Typed invocation of commands registered with a `CommandContract`. */
  readonly commands: CommandExecutor;
  /**
   * Registers the synchronous shutdown failsafe and starts the Host.
   * Call this once from the extension's `activate` entry point; a stopped or
   * failed Application cannot be activated again.
   *
   * @throws when activation fails, after the Host has attempted to roll back
   * framework-owned registrations and Resources. Cleanup failures are also
   * reported through diagnostics.
   */
  activate(context: ExtensionHostContext): Promise<unknown>;
  /**
   * Stops the Host through the single cleanup path. Idempotent and never
   * rejects; cleanup failures are emitted as diagnostics.
   */
  deactivate(): Promise<void>;
  /**
   * What the framework still owns. Read by the Test Host's leak report, and by
   * the Host itself when a shutdown runs out of budget.
   */
  inspect(): ApplicationInspection;
}

/**
 * Wires a plan, capabilities and a host into an application.
 *
 * Capability-agnostic on purpose: the same plan runs on real VS Code adapters and
 * on fakes, which is what lets a Test Host exercise production wiring.
 *
 * @example
 * ```ts
 * const app = createApplication({
 *   plan: compileApplication({ name: 'sample', modules: [projectsModule] }),
 *   capabilities: { commands: fakeCommands, environment: fakeEnvironment },
 * });
 *
 * await app.activate({ subscriptions: [] });
 * await app.commands.execute(RefreshProjects, { force: true });
 * await app.deactivate();
 * ```
 */
export function createApplication(options: CreateApplicationOptions): Application {
  /** Filled by the start phase when `options.exports` is declared. */
  let resolvedExports: unknown;
  let failsafeRegistered = false;
  const plan = options.plan;
  const rootLogger: Logger =
    options.logSink === undefined
      ? createNoopLogger()
      : createLogger(options.logSink, { application: plan.name });

  /**
   * Hosted services that began to start and have not stopped, in start order.
   *
   * One is listed before its `start` runs, so that a `start` that throws still
   * has its resources released; `started` tells which of them get a `stop`.
   */
  const hostedServices: {
    readonly definition: HostedServiceDefinition;
    readonly injected: Readonly<Record<string, unknown>>;
    readonly resources: ResourceScope;
    started: boolean;
  }[] = [];
  const startedServiceIds = (): string[] =>
    hostedServices.filter((service) => service.started).map((service) => service.definition.id);
  const backgroundTasks: Promise<void>[] = [];
  /**
   * Operations that started and have not settled, keyed by id.
   *
   * Bookkeeping on a stream that already exists rather than a second one: the
   * executor stamps every `operation.*` diagnostic with its id, so the events
   * flowing through this file are enough to answer "what is still running?"
   * when a shutdown runs out of budget.
   */
  const inFlightOperations = new Map<
    string,
    { readonly name: string; readonly kind: string; readonly startedAt: number }
  >();
  /** The hosted service being stopped or releasing its resources, if any. */
  let stoppingService: string | undefined;

  // Observability must never interfere: a throwing observer cannot be allowed
  // to fail activation, an operation, or cleanup.
  const emitDiagnostic = (diagnostic: HostDiagnostic): void => {
    try {
      options.onDiagnostic?.(diagnostic);
    } catch {
      // Deliberately swallowed; see above.
    }
  };

  /** Reads a diagnostic field that is `unknown` by contract. */
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');

  const emitOperationDiagnostic = (
    event: string,
    details: Readonly<Record<string, unknown>>
  ): void => {
    const id: unknown = details['operationId'];
    if (typeof id === 'string') {
      if (event === 'operation.started') {
        inFlightOperations.set(id, {
          name: text(details['name']),
          kind: text(details['kind']),
          startedAt: Date.now(),
        });
      } else if (
        event === 'operation.completed' ||
        event === 'operation.cancelled' ||
        event === 'operation.failed'
      ) {
        // The executor settles an operation with exactly one of these, before
        // its `finally` reports any cleanup failure.
        inFlightOperations.delete(id);
      }
    }
    emitDiagnostic({ event, details });
  };

  /**
   * Who is still holding the shutdown budget when it runs out.
   *
   * Ids, names and counts. Command arguments, webview payloads and secret
   * values are deliberately absent: naming the owner is enough to act on, and
   * a diagnostic that carried the work's own data would put it wherever the
   * log goes.
   */
  const describeRemaining = (): Readonly<Record<string, unknown>> => ({
    hostedServices: {
      started: startedServiceIds(),
      ...(stoppingService === undefined ? {} : { stopping: stoppingService }),
    },
    operations: [...inFlightOperations].map(([id, operation]) => ({
      id,
      name: operation.name,
      kind: operation.kind,
      elapsedMs: Date.now() - operation.startedAt,
    })),
    backgroundTasks: backgroundTasks.length,
  });

  /**
   * Waits for tracked background loops to settle, never past the remaining
   * budget. The tasks already carry their own catch handlers, so abandoning an
   * overdue one cannot surface an unhandled rejection.
   */
  const drainBackgroundTasks = async (remainingMs: () => number): Promise<void> => {
    if (backgroundTasks.length === 0) {
      return;
    }
    const pending = [...backgroundTasks];
    backgroundTasks.length = 0;

    let timer: TimerHandle | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = startTimer(() => {
        resolve('timeout');
      }, remainingMs());
    });
    try {
      if ((await Promise.race([Promise.all(pending), timeout])) === 'timeout') {
        emitDiagnostic({
          event: 'application.shutdownTimeout',
          // `pending` rather than the tracked list: this drain took ownership
          // of those promises, so `describeRemaining` no longer counts them.
          details: { phase: 'background', pending: pending.length, ...describeRemaining() },
        });
      }
    } finally {
      timer?.cancel();
    }
  };

  const startHostedService = async (
    definition: HostedServiceDefinition,
    activeContainer: ServiceContainer,
    applicationResources: ResourceScope,
    signal: AbortSignal
  ): Promise<void> => {
    const logger = rootLogger.withFields({ hostedServiceId: definition.id });
    const injected = resolveInjected(definition.dependencies, activeContainer);
    // Attached to the application's own scope, which disposes it if stopping
    // the services never gets that far.
    const resources = createResourceScope(
      `${applicationResources.name}/hostedService:${definition.id}`,
      { signal }
    );
    applicationResources.attach(resources);
    const context: HostedServiceContext = {
      signal,
      resources,
      logger,
      delay: (milliseconds) => delayWithSignal(milliseconds, signal),
    };
    // The exact injected instances are kept so stop() receives the same ones
    // start()/run() got — re-resolving would hand a *different* transient to
    // stop, leaving the one actually started running.
    const service = { definition, injected, resources, started: false };
    hostedServices.push(service);

    emitDiagnostic({
      event: 'hostedService.starting',
      details: { id: definition.id },
    });

    if (definition.start !== undefined) {
      await definition.start(context, injected);
    }
    service.started = true;

    if (definition.run !== undefined) {
      const run = definition.run;
      // Tracked, never fire-and-forget: drained within the budget on stop and
      // on activation failure alike.
      const task = (async () => {
        try {
          await run(context, injected);
        } catch (error) {
          logger.error('background hosted service failed', error);
          emitDiagnostic({
            event: 'hostedService.failed',
            details: { id: definition.id, error },
          });
        }
      })();
      backgroundTasks.push(task);
      // A loop that returned is no longer background work. Left in the list it
      // would be counted by `inspect()` and by the shutdown diagnostics for as
      // long as the application runs. The task itself never rejects.
      void task.then(() => {
        const index = backgroundTasks.indexOf(task);
        if (index >= 0) {
          void backgroundTasks.splice(index, 1);
        }
      });
    }

    emitDiagnostic({ event: 'hostedService.started', details: { id: definition.id } });
  };

  const stopHostedServices = async (
    remainingMs: () => number,
    signal: AbortSignal
  ): Promise<void> => {
    for (let index = hostedServices.length - 1; index >= 0; index -= 1) {
      const service = hostedServices[index];
      // Truncated as the loop goes, so `hostedServices` always names what is
      // still up rather than everything that ever started -- which is what a
      // shutdown-timeout diagnostic has to report. Safe while iterating
      // backwards: only entries at or after the current index are removed.
      hostedServices.length = index;
      if (service === undefined) {
        continue;
      }
      const { definition, injected, resources, started } = service;
      const logger = rootLogger.withFields({ hostedServiceId: definition.id });
      const failed = (message: string, error: unknown): void => {
        logger.error(message, error);
        emitDiagnostic({
          event: 'hostedService.failed',
          details: { id: definition.id, error },
        });
      };
      stoppingService = definition.id;
      if (started && definition.stop !== undefined) {
        const context: HostedServiceStopContext = { signal, logger, remainingMs };
        emitDiagnostic({ event: 'hostedService.stopping', details: { id: definition.id } });
        try {
          await definition.stop(context, injected);
          emitDiagnostic({ event: 'hostedService.stopped', details: { id: definition.id } });
        } catch (error) {
          failed('hosted service stop failed', error);
        }
      }
      // The rest is left to the application's scope, which goes after this and
      // after the loops have been drained: a loop may still be using what it
      // opened, and awaiting an empty scope would only delay the next stop.
      if (definition.run === undefined && resources.size > 0) {
        try {
          await resources.dispose();
        } catch (error) {
          failed('hosted service cleanup failed', error);
        }
      }
      stoppingService = undefined;
    }
  };

  const host = createApplicationHost({
    name: plan.name,
    shutdownTimeoutMs: plan.shutdown.timeoutMs,
    describeRemaining,
    ...(options.onDiagnostic === undefined ? {} : { onDiagnostic: options.onDiagnostic }),

    async start({ registrations, resources, signal, unwinding }) {
      // Runtime preflight: the second stage, checking what definition-time
      // compilation cannot see. It runs *first*, before anything in this
      // function touches VS Code, because some of what follows cannot be undone
      // — `setKeysForSync` writes to persistent storage and survives a failed
      // activation, so declaring sync keys for an application that then refuses
      // to start would leave the platform holding a claim nothing backs. The
      // boundary is: nothing outside this process changes until every check
      // that can run has run. Never skippable — the environment capability is a
      // required option.
      const issues = runtimePreflight(plan, options.capabilities.environment.read());
      for (const issue of issues) {
        emitDiagnostic({
          event: `application.preflight.${issue.severity}`,
          details: { code: issue.code, moduleId: issue.moduleId, message: issue.message },
        });
      }

      const warnings = issues.filter((issue) => issue.severity === PreflightSeverity.Warning);
      for (const warning of warnings) {
        rootLogger.warn(warning.message, { code: warning.code, moduleId: warning.moduleId });
      }

      const errors = issues.filter((issue) => issue.severity === PreflightSeverity.Error);
      if (errors.length > 0) {
        throw new PreflightError(
          errors.map((issue) => ({
            code: issue.code,
            message: issue.message,
            moduleId: issue.moduleId,
          }))
        );
      }

      // Settings accessors are registered by the framework, not by a module, so
      // they are synthesised here and resolve like any other singleton.
      const settingsDescriptors: ServiceDescriptor[] = plan.settings.map((registration) => {
        const capability = options.capabilities.settings;
        if (capability === undefined) {
          throw new Error(
            `Module settings for "${registration.section}" need a settings capability, ` +
              'but none was supplied to createApplication.'
          );
        }
        return {
          token: registration.token,
          lifetime: ServiceLifetime.Singleton,
          dependencies: {},
          create: () =>
            createSettingsAccessor({
              definition: registration,
              capability,
              logger: rootLogger.withFields({ settingsSection: registration.section }),
              onDiagnostic: emitOperationDiagnostic,
            }),
          moduleId: 'framework.settings',
        };
      });

      const storageDescriptors: ServiceDescriptor[] = plan.storage.map((registration) => {
        const capability = options.capabilities.storage;
        if (capability === undefined) {
          throw new Error(
            `Module storage for key "${registration.key}" needs a storage capability, ` +
              'but none was supplied to createApplication.'
          );
        }
        return {
          token: registration.token,
          lifetime: ServiceLifetime.Singleton,
          dependencies: {},
          create: () =>
            createTypedStorage(
              registration.scope === 'global' ? capability.global : capability.workspace,
              registration.key,
              registration.options
            ),
          moduleId: 'framework.storage',
        };
      });

      // setKeysForSync replaces its entire argument, so every syncable key is
      // aggregated and declared exactly once per activation.
      const syncableKeys = plan.storage
        .filter((registration) => registration.syncable === true)
        .map((registration) => registration.key);
      if (syncableKeys.length > 0) {
        options.capabilities.storage?.setKeysForSync([...new Set(syncableKeys)]);
      }

      const secretDescriptors: ServiceDescriptor[] = plan.secrets.map((registration) => {
        const capability = options.capabilities.secrets;
        if (capability === undefined) {
          throw new Error(
            `Module secret "${registration.key}" needs a secrets capability, ` +
              'but none was supplied to createApplication.'
          );
        }
        return {
          token: registration.token,
          lifetime: ServiceLifetime.Singleton,
          dependencies: {},
          create: () =>
            createSecretAccessor(capability, {
              key: registration.key,
              schema: registration.schema,
            }),
          moduleId: 'framework.secrets',
        };
      });

      /**
       * A framework service that exists only where its capability was supplied.
       * Injecting it without one is an error at first resolve, not a silent
       * no-op. The container owns the instance, so whatever it holds is released
       * with the application.
       */
      const capabilityService = <K extends keyof ApplicationCapabilities, T>(
        token: ServiceToken<T>,
        subject: string,
        key: K,
        create: (capability: NonNullable<ApplicationCapabilities[K]>) => T
      ): ServiceDescriptor => ({
        token,
        lifetime: ServiceLifetime.Singleton,
        dependencies: {},
        create: () => {
          const capability = options.capabilities[key];
          if (capability === undefined) {
            throw new Error(
              `${subject} needs ${/^[aeiou]/u.test(key) ? 'an' : 'a'} ${key} capability, ` +
                'but none was supplied to createApplication.'
            );
          }
          return create(capability);
        },
        moduleId: `framework.${key}`,
      });

      // One notification service for the whole application. Suppressed while
      // stopping, so teardown never races a dialog.
      const notificationsDescriptor = capabilityService(
        Notifications,
        'The Notifications service',
        'notifications',
        (capability) =>
          createNotifier(capability, {
            isSuppressed: () => signal.aborted,
            onDiagnostic: emitOperationDiagnostic,
            logger: rootLogger,
          })
      );

      // Every panel still open at shutdown closes with the application rather
      // than outliving it.
      const webviewsDescriptor = capabilityService(
        Webviews,
        'The Webviews service',
        'webviews',
        (capability) => createWebviewService(capability, pagesOf(rootLogger, resources))
      );

      // The change subscription it holds is released with everything else.
      const secretsDescriptor = capabilityService(
        Secrets,
        'The Secrets store',
        'secrets',
        createSecretStore
      );

      const statusBarDescriptor = capabilityService(
        StatusBar,
        'The StatusBar service',
        'statusBar',
        createStatusBarService
      );

      // An event subscription the application forgot to dispose still ends
      // with the application.
      const editorsDescriptor = capabilityService(
        Editors,
        'The Editors service',
        'editors',
        createEditorService
      );

      const localizationDescriptor = capabilityService(
        Localization,
        'The Localization service',
        'localization',
        createLocalization
      );

      const quickInputDescriptor = capabilityService(
        QuickInput,
        'The QuickInput service',
        'quickInput',
        createQuickInputService
      );

      /**
       * What a handler finds on its context without declaring anything.
       *
       * The line is what a handler *body* talks to the user and the document
       * with. `StatusBar` is here because `flash` is a transient handler action,
       * while `defineStatusBarItem` is a long-lived Application declaration;
       * those two lifetimes intentionally share one service token.
       *
       * What stays explicit: `Webviews`, `FileWatchers` and `Operations`,
       * which a handler reaches for rarely enough that declaring them is worth
       * the reader knowing, and `Secrets`, where "this module touches secrets"
       * is worth saying out loud.
       */
      const standardServices: StandardServices = {
        notify: Notifications,
        // Nobody is left to use the answer once the operation is cancelled, so
        // the question does not stay on the screen.
        ask: (services, operationSignal) =>
          quickInputUntil(services.get(QuickInput), operationSignal),
        l10n: Localization,
        editors: Editors,
        commands: Commands,
        status: StatusBar,
      };

      /**
       * Starts operations of one kind. `activeContainer` is only read when
       * something resolves a service or a page asks for something, which cannot
       * happen before the container exists.
       */
      const operationsOf = (
        kind: OperationKind,
        logger: Logger,
        parentResources: ResourceScope
      ): OperationsService =>
        createOperationsService({
          kind,
          applicationSignal: signal,
          parentResources,
          logger,
          services: activeContainer,
          progress: options.capabilities.progress,
          onDiagnostic: emitOperationDiagnostic,
          standard: standardServices,
        });

      /** What the pages of webviews need of the application. */
      const pagesOf = (
        logger: Logger,
        parentResources: ResourceScope
      ): Pick<WebviewPage, 'operations' | 'logger'> => ({
        operations: operationsOf(OperationKind.WebviewRequest, logger, parentResources),
        logger,
      });

      const commandsDescriptor: ServiceDescriptor = {
        token: Commands,
        lifetime: ServiceLifetime.Singleton,
        dependencies: {},
        // The same capability the framework registers against, so a fake host
        // sees an application's outgoing calls too.
        create: () => createCommandsService(options.capabilities.commands),
        moduleId: 'framework.commands',
      };

      // A watcher the application forgot to dispose still stops with the
      // application.
      const fileWatchersDescriptor = capabilityService(
        FileWatchers,
        'The FileWatchers service',
        'fileWatchers',
        createFileWatcherService
      );

      // A folder subscription the application forgot to dispose still ends with
      // the application.
      const workspaceDescriptor = capabilityService(
        Workspace,
        'The Workspace service',
        'workspace',
        createWorkspaceService
      );

      const clipboardDescriptor = capabilityService(
        Clipboard,
        'The Clipboard service',
        'clipboard',
        createClipboardService
      );

      const logChannelDescriptor = capabilityService(
        LogChannel,
        'The LogChannel service',
        'logChannel',
        createLogChannelService
      );

      const logDescriptor: ServiceDescriptor = {
        token: Log,
        lifetime: ServiceLifetime.Singleton,
        dependencies: {},
        // The same logger every operation derives from, so a service and a
        // handler write to one place with one configured level.
        create: () => rootLogger,
        moduleId: 'framework.log',
      };

      const operationsDescriptor: ServiceDescriptor = {
        token: Operations,
        lifetime: ServiceLifetime.Singleton,
        dependencies: {},
        create: () => operationsOf(OperationKind.Task, rootLogger, resources),
        moduleId: 'framework.operations',
      };

      const statusBarDescriptors: ServiceDescriptor[] = plan.statusBarItems.map((item) => {
        const capability = options.capabilities.statusBar;
        if (capability === undefined) {
          throw new Error(
            `Status bar item "${item.id}" needs a statusBar capability, ` +
              'but none was supplied to createApplication.'
          );
        }
        return {
          token: item.token,
          lifetime: ServiceLifetime.Singleton,
          dependencies: {},
          create: () =>
            createManagedStatusBarItem(
              capability.createItem(item.id, item.alignment ?? 'left', item.priority),
              item
            ),
          moduleId: 'framework.statusBar',
        };
      });

      const languageStatusDescriptors: ServiceDescriptor[] = plan.languageStatusItems.map(
        (item) => {
          const capability = options.capabilities.languageStatus;
          if (capability === undefined) {
            throw new Error(
              `Language status item "${item.id}" needs a languageStatus capability, ` +
                'but none was supplied to createApplication.'
            );
          }
          return {
            token: item.token,
            lifetime: ServiceLifetime.Singleton,
            dependencies: {},
            create: () =>
              createManagedLanguageStatusItem(capability.createItem(item.id, item.selector), item),
            moduleId: 'framework.languageStatus',
          };
        }
      );

      // A declared tree view's controller is made here and given its view when
      // the module binds: a service may ask for one before the view exists, and
      // the provider of that very view is the likeliest to.
      const treeViewControllers = new Map<string, TreeViewController>();
      const treeViewDescriptors: ServiceDescriptor[] = plan.treeViews.flatMap((view) => {
        if (view.token === undefined) {
          return [];
        }
        const controller = createTreeViewController();
        treeViewControllers.set(view.id, controller);
        resources.defer(() => {
          controller.close();
        });
        return {
          token: view.token,
          lifetime: ServiceLifetime.Singleton,
          dependencies: {},
          create: () => controller.view,
          moduleId: 'framework.treeViews',
        };
      });

      // And a declared webview view's, for the same reason and one more: there
      // is no view to hand it until the user has opened it.
      const webviewViewControllers = new Map<string, WebviewViewController>();
      const webviewViewDescriptors: ServiceDescriptor[] = plan.webviewViews.flatMap((view) => {
        if (view.token === undefined) {
          return [];
        }
        const controller = createWebviewViewController();
        webviewViewControllers.set(view.id, controller);
        resources.defer(() => {
          controller.close();
        });
        return {
          token: view.token,
          lifetime: ServiceLifetime.Singleton,
          dependencies: {},
          create: () => controller.view,
          moduleId: 'framework.webviewViews',
        };
      });

      const activeContainer = createServiceContainer({
        descriptors: [
          ...plan.services,
          ...settingsDescriptors,
          ...storageDescriptors,
          ...secretDescriptors,
          notificationsDescriptor,
          quickInputDescriptor,
          localizationDescriptor,
          editorsDescriptor,
          webviewsDescriptor,
          secretsDescriptor,
          statusBarDescriptor,
          commandsDescriptor,
          fileWatchersDescriptor,
          workspaceDescriptor,
          clipboardDescriptor,
          logChannelDescriptor,
          logDescriptor,
          operationsDescriptor,
          ...statusBarDescriptors,
          ...languageStatusDescriptors,
          ...treeViewDescriptors,
          ...webviewViewDescriptors,
          // The container keeps the last descriptor for each token.
          ...(options.overrides?.values() ?? []),
        ],
        resources,
      });

      // Registered before any module, so LIFO unwinding disposes singletons
      // *after* every module resource that might depend on them.
      resources.deferAsync(() => activeContainer.dispose());

      for (const module of plan.modules) {
        const moduleRegistrations = registrations.detachedChild(module.id);
        const moduleResources = resources.detachedChild(module.id);

        emitDiagnostic({ event: 'module.binding', details: { id: module.id } });
        try {
          bindCommands({
            commands: module.commands,
            textEditorCommands: module.textEditorCommands,
            capability: options.capabilities.commands,
            registrations: moduleRegistrations,
            resources: moduleResources,
            applicationSignal: signal,
            logger: rootLogger.withFields({ moduleId: module.id }),
            services: activeContainer,
            progress: options.capabilities.progress,
            onDiagnostic: emitOperationDiagnostic,
            standard: standardServices,
            // The capability layer owns the editor API; the binder is in
            // foundation and may not reach into it.
            toEditor: toActiveEditor,
          });

          for (const registration of module.rawRegistrations) {
            // Synchronous by contract: an async bind could let a half-bound
            // module commit.
            const result: unknown = registration.bind(
              {
                registrations: moduleRegistrations,
                resources: moduleResources,
                logger: rootLogger.withFields({ rawRegistrationId: registration.id }),
                services: activeContainer.createResolver(moduleResources),
              },
              resolveInjected(registration.dependencies, activeContainer)
            );
            if (isThenable(result)) {
              claimRejection(result);
              throw new AsyncCallbackError(`raw registration "${registration.id}" bind`, module.id);
            }
          }

          const pages = pagesOf(rootLogger.withFields({ moduleId: module.id }), moduleResources);

          for (const view of module.webviewViews) {
            const capability = options.capabilities.webviews;
            if (capability === undefined) {
              throw new Error(
                `Webview view "${view.id}" needs a webviews capability, ` +
                  'but none was supplied to createApplication.'
              );
            }
            // View dependencies have Module lifetime and are reused across
            // resolve calls. Per-incarnation state belongs in the callback.
            const injected = resolveInjected(view.dependencies, activeContainer);

            // Each incarnation's RPC channel is owned for exactly as long as
            // that incarnation. A view that is torn down and resolved again
            // gets a new channel, and without this the old one keeps a live
            // message subscription and a pending map nothing can settle.
            //
            // Measured on 1.132.0 desktop (`fixtures/extension-host`): ordinary
            // hide/show does *not* end an incarnation — the same webview comes
            // back. So this covers the paths that retire the pane rather than a
            // leak you can watch accumulate, and the fixture reports which of
            // the two a given version does.
            const page = { ...pages, name: view.id, protocol: view.protocol };
            const surfaces = trackWebviewSurfaces(capability, page);
            const controller = webviewViewControllers.get(view.id);
            const native = capability.registerViewProvider(
              view.id,
              async (surface, { state, token }) => {
                const { content, signal: ended } = surfaces.manage(surface);
                controller?.fill(surface, content);
                // Neither source outlives the content, so there is nothing to
                // detach from them afterwards.
                const { signal } = combineAbortSignals([ended, toAbortSignal(token)]);
                await view.resolve(content, injected, {
                  state: checkedState(page, state),
                  signal,
                });
              },
              view.options
            );
            moduleRegistrations.own(native);
            // Whatever is still on screen when the module unbinds: the platform
            // will not fire `onDidDispose` for a view that outlives us.
            moduleRegistrations.defer(() => {
              surfaces.disposeAll();
            });
            if (controller !== undefined) {
              // Owned last, so that it lets go of the view first.
              moduleRegistrations.own(controller.attach(native));
            }
          }

          for (const serializer of module.webviewSerializers) {
            const capability = options.capabilities.webviews;
            if (capability === undefined) {
              throw new Error(
                `Webview panel restorer "${serializer.viewType}" needs a webviews capability, ` +
                  'but none was supplied to createApplication.'
              );
            }
            // Restorer dependencies are resolved once with the Module, not once
            // per restored panel.
            const injected = resolveInjected(serializer.dependencies, activeContainer);
            // A restored panel's channel is owned the way a view incarnation's
            // is: closed when the user closes the tab, and closed with the
            // module for a panel still open then. The panel itself belongs to
            // the platform, which brought it back, and is left open.
            const page = { ...pages, name: serializer.viewType, protocol: serializer.protocol };
            const surfaces = trackWebviewSurfaces(capability, page);
            moduleRegistrations.own(
              capability.registerPanelSerializer(
                serializer.viewType,
                async (surface, state) => {
                  const panel = managedPanel(surfaces.manage(surface).content, surface);
                  await serializer.restore(panel, checkedState(page, state), injected);
                },
                serializer.options
              )
            );
            moduleRegistrations.defer(() => {
              surfaces.disposeAll();
            });
          }

          for (const view of module.treeViews) {
            const capability = options.capabilities.treeViews;
            if (capability === undefined) {
              throw new Error(
                `Tree view "${view.id}" needs a treeViews capability, ` +
                  'but none was supplied to createApplication.'
              );
            }
            const injected = resolveInjected(view.dependencies, activeContainer);
            const viewOptions = view.resolveOptions?.(injected) ?? view.options;
            const provider = view.resolveProvider(injected) as { dispose?(): void } | undefined;
            // Claim a view-created provider before anything below can fail, so
            // that a rejected one is released too. DI already owns its
            // disposable services.
            if (typeof provider?.dispose === 'function' && !activeContainer.owns(provider)) {
              moduleRegistrations.own(provider as { dispose(): void });
            }
            const source = toTreeDataSource(provider, view);
            const native = capability.create(view.id, source, viewOptions);
            moduleRegistrations.own(native);
            const controller = treeViewControllers.get(view.id);
            if (controller !== undefined) {
              // Owned after the view, so that it lets go of it first.
              moduleRegistrations.own(controller.attach(native));
            }
          }

          for (const watcher of module.fileWatchers) {
            const capability = options.capabilities.fileWatchers;
            if (capability === undefined) {
              throw new Error(
                `File watcher "${watcher.id}" needs a fileWatchers capability, ` +
                  'but none was supplied to createApplication.'
              );
            }
            const managed = createManagedFileWatcher(capability, watcher);
            // The module scope owns the native watchers and their timers.
            moduleRegistrations.own(managed);
            managed.onDidChange((batch) => {
              // Each batch is an operation: signal, logger, scope, error
              // classification. runOperation already logs failures, so the
              // rejection is deliberately consumed here -- a watcher batch has
              // no caller to reject to.
              void runOperation(
                {
                  kind: OperationKind.FileWatcher,
                  name: `fileWatcher:${watcher.id}`,
                  applicationSignal: signal,
                  parentResources: resources,
                  logger: rootLogger.withFields({ moduleId: module.id }),
                  services: activeContainer,
                  progress: options.capabilities.progress,
                  onDiagnostic: emitOperationDiagnostic,
                  standard: standardServices,
                },
                (operation) =>
                  watcher.handle(
                    operation,
                    batch,
                    resolveInjected(watcher.dependencies, operation.services)
                  )
              ).catch(() => undefined);
            });
          }

          for (const watcher of module.editorWatchers) {
            if (options.capabilities.editors === undefined) {
              throw new Error(
                `Editor watcher "${watcher.id}" needs an editors capability, ` +
                  'but none was supplied to createApplication.'
              );
            }
            // The application's one Editors service, which is also what a
            // handler reads through `context.editors`: a document in a batch
            // is the object the handler would be handed there.
            const editors = activeContainer.createResolver(moduleResources).get(Editors);
            // The module scope owns the subscriptions and the timer.
            moduleRegistrations.own(
              createManagedEditorWatcher(editors, watcher, (batch) => {
                // Each batch is an operation, as a file watcher's is, and its
                // rejection is consumed for the same reason: runOperation has
                // logged it, and a batch has no caller to reject to.
                void runOperation(
                  {
                    kind: OperationKind.EditorWatcher,
                    name: `editorWatcher:${watcher.id}`,
                    applicationSignal: signal,
                    parentResources: resources,
                    logger: rootLogger.withFields({ moduleId: module.id }),
                    services: activeContainer,
                    progress: options.capabilities.progress,
                    onDiagnostic: emitOperationDiagnostic,
                    standard: standardServices,
                  },
                  (operation) =>
                    watcher.handle(
                      operation,
                      batch,
                      resolveInjected(watcher.dependencies, operation.services)
                    )
                ).catch(() => undefined);
              })
            );
          }

          // Ownership transfer only after the module bound cleanly.
          registrations.attach(moduleRegistrations);
          resources.attach(moduleResources);
          emitDiagnostic({ event: 'module.bound', details: { id: module.id } });
        } catch (error) {
          // Both scopes are detached: nothing else holds them, so a phase that
          // is skipped is a phase whose contents leak for the session. They are
          // therefore attempted independently — a registration whose dispose
          // throws must not take the module's resources down with it.
          const cleanupErrors: unknown[] = [];
          try {
            moduleRegistrations.dispose();
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
          // Within the budget: one that never closes must not keep the failure
          // below from being reported.
          await unwinding().within(
            'module-resources',
            async () => {
              try {
                await moduleResources.dispose();
              } catch (cleanupError) {
                cleanupErrors.push(cleanupError);
              }
            },
            moduleResources
          );

          // The activation failure is what the caller has to act on, so it is
          // what propagates. A cleanup that also failed is reported rather than
          // thrown: replacing the cause with a consequence is how a startup
          // failure becomes unreadable.
          if (cleanupErrors.length > 0) {
            rootLogger.error(
              `rollback of module "${module.id}" did not complete cleanly`,
              new ScopeCleanupError(module.id, cleanupErrors)
            );
            emitDiagnostic({
              event: 'module.rollbackFailed',
              details: { id: module.id, errors: cleanupErrors },
            });
          }

          emitDiagnostic({ event: 'module.failed', details: { id: module.id, error } });
          throw error;
        }
      }

      // Declared UI items appear at activation, not at first injection. The
      // container still owns them (they are ordinary singletons), so disposal
      // stays in reverse creation order with everything else.
      if (plan.statusBarItems.length > 0 || plan.languageStatusItems.length > 0) {
        const resolver = activeContainer.createResolver(resources);
        for (const item of plan.statusBarItems) {
          resolver.get(item.token);
        }
        for (const item of plan.languageStatusItems) {
          resolver.get(item.token);
        }
      }

      // Hosted services run on a signal that aborts either with the whole
      // application *or* when activation fails partway: a background run()
      // started by service A must not survive service B's failed start.
      const activationController = new AbortController();
      const hostedSignal = combineAbortSignals([signal, activationController.signal]);
      resources.defer(() => {
        hostedSignal.dispose();
      });

      // Once a hosted service has started, activation can still end three
      // ways short of running: a later start fails, a stop is requested while
      // services are starting, or the exports cannot be built. The host rolls
      // back registrations and resources in every case, but it runs no stop
      // hook for an application that never ran — so each of them unwinds here,
      // under one absolute deadline, mirroring a normal shutdown: abort the
      // started services, stop them in reverse, then drain their background
      // loops, and only then fail activation.
      const stopRequested = (): OperationCancelledError =>
        new OperationCancelledError(CancellationReason.ApplicationStopping);
      try {
        for (const definition of plan.hostedServices) {
          // A stop that arrived during an earlier start: starting another
          // service would hand it a signal that has already aborted, so a
          // subscription it ties to that signal would never be released.
          if (signal.aborted) {
            throw stopRequested();
          }
          await startHostedService(definition, activeContainer, resources, hostedSignal.signal);
        }
        if (signal.aborted) {
          throw stopRequested();
        }

        // Last, so everything it is built from has started.
        if (options.exports !== undefined) {
          const api = options.exports.create(
            resolveInjected(options.exports.inject, activeContainer)
          );
          if (isThenable(api)) {
            // Do not let an unfinished API keep activation pending on shutdown.
            // Racing also observes a rejection that arrives after cancellation.
            let cancel!: () => void;
            const stopped = new Promise<never>((_resolve, reject) => {
              cancel = () => reject(stopRequested());
            });
            signal.addEventListener('abort', cancel, { once: true });
            try {
              if (signal.aborted) cancel();
              resolvedExports = await Promise.race([api, stopped]);
            } finally {
              signal.removeEventListener('abort', cancel);
            }
          } else {
            resolvedExports = api;
          }
          if (signal.aborted) throw stopRequested();
        }
      } catch (error) {
        activationController.abort(stopRequested());
        const { remainingMs, within } = unwinding();
        await within('hosted-services', () => stopHostedServices(remainingMs, abortedSignal()));
        await drainBackgroundTasks(remainingMs);
        throw error;
      }
    },

    async stop({ remainingMs }) {
      await stopHostedServices(remainingMs, abortedSignal());
      // Background loops observe the aborted signal; give them the rest of
      // the budget to notice, but never wait past it.
      await drainBackgroundTasks(remainingMs);
    },
  });

  return {
    host,
    commands: createCommandExecutor(options.capabilities.commands),

    async activate(context: ExtensionHostContext): Promise<unknown> {
      // The single failsafe — and the ONLY thing the framework puts on
      // context.subscriptions. The Extension Host may dispose subscriptions
      // while deactivate() is still pending, so this must remain safe in the
      // middle of the stop pipeline. Safety comes from beginStop() being
      // state-guarded and idempotent, not from an assumed callback order.
      if (!failsafeRegistered) {
        context.subscriptions.push({
          dispose: () => {
            host.beginStop(StopReason.ContextDisposed);
          },
        });
        failsafeRegistered = true;
      }
      await host.start();
      return resolvedExports;
    },

    deactivate(): Promise<void> {
      return host.stop(StopReason.Deactivate);
    },

    inspect(): ApplicationInspection {
      return {
        ...host.inspect(),
        hostedServices: startedServiceIds(),
        operations: [...inFlightOperations.keys()],
        backgroundTasks: backgroundTasks.length,
      };
    },
  };
}

/**
 * Takes what a tree view's provider callback returned as the source of its rows.
 *
 * Declared as `unknown` for a view described in place, because no one element
 * type fits every view, and only as good as its types for a declared one. A
 * value without the two methods would register fine and leave the view empty:
 * VS Code calls them later, and the failure would be its own.
 */
function toTreeDataSource(provider: unknown, view: TreeViewRegistration): TreeDataSource<never> {
  const owner = `Tree view "${view.id}" in module "${view.moduleId}"`;
  // Under the name its author wrote.
  const callback = view.token === undefined ? 'resolveProvider' : 'provider';
  if (isThenable(provider)) {
    claimRejection(provider);
    throw new AsyncCallbackError(callback, owner);
  }
  if (provider === undefined || provider === null) {
    throw new TypeError(`${owner}: ${callback} returned ${String(provider)}.`);
  }
  const methods = provider as Partial<TreeDataSource<never>>;
  const missing = (['getTreeItem', 'getChildren'] as const).filter(
    (name) => typeof methods[name] !== 'function'
  );
  if (missing.length > 0) {
    throw new TypeError(`${owner}: ${callback} returned a value without ${missing.join(' and ')}.`);
  }
  return provider as TreeDataSource<never>;
}

/** An already-aborted signal, for stop contexts. */
function abortedSignal(): AbortSignal {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
}
