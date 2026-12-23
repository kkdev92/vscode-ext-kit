/**
 * @packageDocumentation
 * Production composition root for a framework application.
 *
 * This is the only step that couples an {@link ApplicationPlan} to VS Code:
 * `defineExtension` compiles declarations without touching the editor, while
 * `activate` creates every real adapter and hands ownership to the application
 * host. Unit tests run the exposed plan through `createTestHost`; code that uses
 * the raw `vscode` API bypasses those fakes and still needs an Extension Host
 * test.
 *
 * Keep lifecycle ownership here singular. Adding another activation path,
 * putting application-owned registrations directly on
 * `ExtensionContext.subscriptions`, or constructing capabilities during module
 * evaluation would bypass preflight/rollback/shutdown guarantees.
 */
import * as vscode from 'vscode';

import { createApplication } from '../../foundation/application/application.js';
import type { Application } from '../../foundation/application/application.js';
import { compileApplication } from '../../foundation/application/plan.js';
import type { ApplicationPlan } from '../../foundation/application/plan.js';
import { createCommandExecutor } from '../../foundation/commands/binder.js';
import type { CommandExecutor } from '../../foundation/commands/binder.js';
import type { HostDiagnostic } from '../../foundation/hosting/application-host.js';
import { InvalidHostStateError } from '../../foundation/internal/errors.js';
import { ErrorKind, FrameworkError } from '../../foundation/operations/errors.js';
import type { ModuleDefinition } from '../../foundation/modules/definition.js';
import type { Injected, ServiceMap } from '../../foundation/services/token.js';
import { createVSCodeCommandCapability } from './commands.js';
import { createVSCodeEnvironmentCapability } from './environment.js';
import { createVSCodeEditorCapability } from '../capabilities/editor.js';
import { createVSCodeFileWatcherCapability } from '../capabilities/filewatcher.js';
import { createVSCodeWorkspaceCapability } from '../capabilities/workspace.js';
import { createVSCodeClipboardCapability } from '../capabilities/clipboard.js';
import { createVSCodeLanguageStatusCapability } from '../capabilities/language-status.js';
import { createVSCodeLocalizationCapability } from '../capabilities/l10n.js';
import { createVSCodeLogChannelCapability } from '../capabilities/log-channel.js';
import { createVSCodeNotificationCapability } from '../capabilities/notifications.js';
import { createVSCodeProgressCapability } from '../capabilities/progress.js';
import { createVSCodeQuickInputCapability } from '../capabilities/quick-input.js';
import { createVSCodeStatusBarCapability } from '../capabilities/statusbar.js';
import { createVSCodeTreeViewCapability } from '../capabilities/treeview.js';
import { createVSCodeWebviewCapability } from '../capabilities/webview.js';
import {
  createVSCodeSecretsCapability,
  createVSCodeStorageCapability,
} from '../capabilities/storage.js';
import { createVSCodeSettingsCapability } from './settings.js';
import { createLogChannelSink } from './logging.js';

/**
 * What an extension publishes to other extensions.
 *
 * VS Code reads it off whatever `activate` resolves to, so it has to be built
 * during activation and after the services it is made of — declaring it lets
 * the framework do both, instead of the extension keeping a mutable module
 * variable and hoping it was filled.
 *
 * @example
 * ```ts
 * const app = defineExtension({
 *   name: 'Sample',
 *   modules: [sampleModule],
 *   exports: {
 *     inject: { index: ProjectIndex },
 *     create: ({ index }) => ({ count: () => index.count() }),
 *   },
 * });
 *
 * // Resolves to { count(): number }
 * export const activate = app.activate;
 * ```
 */
export interface ExtensionExports<TMap extends ServiceMap, TApi> {
  readonly inject: TMap;
  /** Activation waits for a returned promise. Rejection rolls back started services. */
  readonly create: (injected: Injected<TMap>) => TApi;
}

/**
 * {@link defineExtension} options for an extension that publishes an API.
 *
 * Separate from {@link DefineExtensionOptions} rather than an intersection with
 * it: TypeScript infers `TMap` and `TApi` from a parameter it can read
 * directly, and stops inferring once the declaration is behind an `&`.
 */
export interface DefineExtensionOptionsWithExports<
  TMap extends ServiceMap,
  TApi,
> extends DefineExtensionOptions {
  readonly exports: ExtensionExports<TMap, TApi>;
}

/** Options for {@link defineExtension}. */
export interface DefineExtensionOptions {
  /** Human-readable application name; also used for the framework log channel. */
  readonly name: string;
  /**
   * Immutable modules in binding order.
   *
   * The order is observable during activation and reverse-order teardown, so
   * treat a reorder as a lifecycle change rather than cosmetic sorting.
   */
  readonly modules: readonly ModuleDefinition[];
  /** Shutdown policy. Omit it to use the host's conservative default budget. */
  readonly shutdown?: { readonly timeoutMs?: number } | undefined;
  /**
   * Receives lifecycle diagnostics synchronously as the host emits them.
   * Observer exceptions are ignored. Keep the callback lightweight because it
   * is not awaited and runs on lifecycle/operation paths.
   */
  readonly onDiagnostic?: ((diagnostic: HostDiagnostic) => void) | undefined;
}

/**
 * An extension, ready to be re-exported from `extension.ts`.
 *
 * `deactivate` is the single cleanup path; `activate` registers only a
 * synchronous failsafe on `context.subscriptions`.
 *
 * One application per definition. A second `activate` while the first is
 * starting or running joins that start and resolves to the same value; after
 * `deactivate`, or after a start that failed, it rejects with a
 * `FrameworkError` of kind `activation` (code `EXTENSION_NOT_RESTARTABLE`)
 * rather than building a second application. VS Code activates an extension
 * once per session, so this only shows up in a test that reuses one
 * definition — build one per test, or run the plan through `createTestHost`.
 */
export interface ExtensionApplication<TApi = void> {
  /**
   * Declared as a property, not a method, so `export const activate = app.activate`
   * is safe: an extracted method would lose its receiver.
   */
  readonly activate: (context: vscode.ExtensionContext) => Promise<TApi>;
  /** Idempotent entry to the application's single asynchronous stop path. */
  readonly deactivate: () => Promise<void>;
  /** Typed command invocation, usable from anywhere in the extension. */
  readonly commands: CommandExecutor;
  /** The compiled plan. Exposed so tests can run it on fakes. */
  readonly plan: ApplicationPlan;
}

/**
 * Defines an extension.
 *
 * Static preflight runs synchronously when this function is called (normally
 * while the extension entry module is evaluated), so an id clash or a broken
 * service graph fails before VS Code is touched. Environment-dependent
 * preflight still runs during activation, when trust/workspace/host facts exist.
 * No VS Code API is called until `activate`.
 *
 * @example
 * ```ts
 * // extension.ts
 * const app = defineExtension({ name: 'Sample', modules: [projectsModule] });
 *
 * export const activate = app.activate;
 * export const deactivate = app.deactivate;
 * ```
 *
 * @group Declarations
 */
// The exports overload comes first on purpose: TypeScript takes the earliest
// match, and the plain one accepts these options too — leaving `TMap`
// uninferred and the `create` parameter implicitly `any`.
export function defineExtension<TMap extends ServiceMap, TApi>(
  options: DefineExtensionOptionsWithExports<TMap, TApi>
): ExtensionApplication<Awaited<TApi>>;
export function defineExtension(options: DefineExtensionOptions): ExtensionApplication;
export function defineExtension(
  options: DefineExtensionOptions & {
    readonly exports?: ExtensionExports<ServiceMap, unknown> | undefined;
  }
): ExtensionApplication<unknown> {
  const api = options.exports;
  // Capture the factory alongside its dependency map, including its original receiver.
  const createApi = api?.create.bind(api);
  const plan = compileApplication({
    name: options.name,
    modules: options.modules,
    ...(api === undefined ? {} : { exportDependencies: api.inject }),
    ...(options.shutdown === undefined ? {} : { shutdown: options.shutdown }),
  });

  const capability = createVSCodeCommandCapability();
  let application: Application | undefined;
  let channel: vscode.LogOutputChannel | undefined;

  return {
    plan,
    commands: createCommandExecutor(capability),

    activate: async (context: vscode.ExtensionContext): Promise<unknown> => {
      // One application per definition. A second call while the first is
      // starting or running joins it: the host's start is single-flight, so
      // this resolves to the same value and creates nothing. Once the host has
      // stopped or failed there is nothing to join, and building a fresh
      // application here would give VS Code an extension it never asked for,
      // on a log channel it never saw closed. The host says no; the facade
      // says it in the vocabulary a consumer already handles.
      if (application !== undefined) {
        try {
          return await application.activate(context);
        } catch (error) {
          if (error instanceof InvalidHostStateError) {
            const state = application.host.state;
            throw new FrameworkError({
              kind: ErrorKind.Activation,
              code: 'EXTENSION_NOT_RESTARTABLE',
              message: `"${options.name}" cannot be activated again: its application is ${state}.`,
              details: { state },
              cause: error,
            });
          }
          throw error;
        }
      }

      // Created here, not at import time: creating a channel is a VS Code call.
      //
      // Deliberately NOT pushed onto context.subscriptions: VS Code may dispose
      // subscriptions before an asynchronous deactivate() has settled. That
      // would kill the log sink in the middle of the stop pipeline. The
      // application's deactivate() below disposes it after stop completes. The
      // framework therefore adds only the host's synchronous failsafe to the
      // caller's existing context subscriptions.
      channel = vscode.window.createOutputChannel(options.name, { log: true });

      application = createApplication({
        plan,
        capabilities: {
          commands: capability,
          settings: createVSCodeSettingsCapability(),
          environment: createVSCodeEnvironmentCapability(),
          storage: createVSCodeStorageCapability(context),
          secrets: createVSCodeSecretsCapability(context),
          fileWatchers: createVSCodeFileWatcherCapability(),
          workspace: createVSCodeWorkspaceCapability(),
          clipboard: createVSCodeClipboardCapability(),
          logChannel: createVSCodeLogChannelCapability(channel),
          notifications: createVSCodeNotificationCapability(),
          progress: createVSCodeProgressCapability(),
          statusBar: createVSCodeStatusBarCapability(),
          languageStatus: createVSCodeLanguageStatusCapability(),
          quickInput: createVSCodeQuickInputCapability(),
          treeViews: createVSCodeTreeViewCapability(),
          localization: createVSCodeLocalizationCapability(),
          editors: createVSCodeEditorCapability(),
          webviews: createVSCodeWebviewCapability(context.extensionUri),
        },
        ...(createApi === undefined || plan.exportDependencies === undefined
          ? {}
          : { exports: { inject: plan.exportDependencies, create: createApi } }),
        logSink: createLogChannelSink(channel),
        ...(options.onDiagnostic === undefined ? {} : { onDiagnostic: options.onDiagnostic }),
      });

      try {
        return await application.activate(context);
      } catch (error) {
        // Activation rolled back; nothing will log through this channel again.
        channel.dispose();
        channel = undefined;
        throw error;
      }
    },

    deactivate: async (): Promise<void> => {
      try {
        await application?.deactivate();
      } finally {
        // Disposed only after the stop pipeline settles, so the log sink stays
        // alive for every shutdown log line.
        channel?.dispose();
        channel = undefined;
      }
    },
  };
}
