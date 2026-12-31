/**
 * Definition-time compiler for extension applications.
 *
 * `defineModule` produces immutable module declarations; this file combines
 * them into one `ApplicationPlan` and rejects conflicts before activation.
 * Runtime host facts such as workspace trust are intentionally left to
 * `runtimePreflight`, while ids, dependency reachability, lifetime rules and
 * declaration-wide uniqueness are checked here without creating services or
 * touching the platform.
 *
 * When adding a new declaration kind, update all three parts together: flatten
 * it from modules, validate every identity/dependency invariant it introduces,
 * and include a frozen collection in the returned plan. The two invariants
 * every kind shares are one row each in `compileApplication`: a
 * `reportRepeated` row for what has to be unique, and a `reportUnregistered`
 * row if its declarations inject services. If the Application synthesises an
 * injectable service for that declaration, its token must also be included in
 * the `registered` set below.
 */
import type { CommandDefinition, TextEditorCommandDefinition } from '../commands/definition.js';
import type { HostedServiceDefinition } from '../hosted-services/definition.js';
import { declared } from '../internal/declared.js';
import { PreflightError } from '../internal/errors.js';
import type { PreflightProblem } from '../internal/errors.js';
import { snapshotTokens } from '../modules/definition.js';
import type { ModuleDefinition } from '../modules/definition.js';
import type { ServiceDescriptor } from '../services/descriptors.js';
import { validateServiceGraph } from '../services/graph.js';
import type { ServiceGraphIssueCode } from '../services/graph.js';
import type { ServiceMap, ServiceToken } from '../services/token.js';
import type { RawRegistrationDefinition } from '../raw/definition.js';
import type { SettingsRegistration } from '../settings/definition.js';
import type {
  SecretRegistration,
  StorageRegistration,
} from '../../capabilities/storage/definition.js';
import type {
  LanguageStatusItemDefinition,
  StatusBarItemDefinition,
} from '../../capabilities/ui/definition.js';
import { Editors } from '../../capabilities/editor/editor.js';
import type { EditorWatcherDefinition } from '../../capabilities/editor/watcher-definition.js';
import { Secrets } from '../../capabilities/secrets/secrets.js';
import { StatusBar } from '../../capabilities/ui/status-bar-service.js';
import { Localization } from '../../capabilities/l10n/localization.js';
import { Webviews } from '../../capabilities/views/webview/host.js';
import { Notifications } from '../../capabilities/ui/notifications.js';
import { QuickInput } from '../../capabilities/ui/quick-input-service.js';
import { Commands } from '../../capabilities/commands/commands.js';
import { FileWatchers } from '../../capabilities/workspace/watch-service.js';
import { Workspace } from '../../capabilities/workspace/workspace.js';
import { Clipboard } from '../../capabilities/clipboard/clipboard.js';
import { LogChannel } from '../../capabilities/ui/log-channel.js';
import { Operations } from '../operations/service.js';
import { Log } from '../logging/token.js';
import type { TreeViewRegistration } from '../../capabilities/views/definition.js';
import type {
  WebviewPanelSerializerDefinition,
  WebviewViewRegistration,
} from '../../capabilities/views/webview/definition.js';
import type { FileWatcherDefinition } from '../../capabilities/workspace/watcher-definition.js';

/** Shutdown policy shared by every phase of an Application stop. */
interface ShutdownPolicy {
  /**
   * Total budget in milliseconds for stop hooks, drains and resource cleanup.
   * Undoing a start that failed has one of the same length.
   */
  readonly timeoutMs: number;
}

/**
 * An immutable, validated application.
 *
 * Definition-time invariants have been checked before this exists, so runtime
 * binding does not discover an internal id clash or broken dependency graph.
 * Platform conflicts and host-dependent requirements can still fail activation
 * and are rolled back by the Application Host.
 *
 * To a consumer this is a handle: `defineExtension` produces it, `createTestHost`
 * and `describePlan` consume it. Its members carry the framework's own
 * definition records and are not a public contract — `describePlan` is the
 * readable form, and the shape a tool should depend on.
 */
export interface ApplicationPlan {
  /** @internal */
  readonly exportDependencies?: ServiceMap;
  /** @internal */
  readonly name: string;
  /** @internal */
  readonly modules: readonly ModuleDefinition[];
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
  /** @internal */
  readonly shutdown: ShutdownPolicy;
}

/** Options for {@link compileApplication}. */
export interface CompileApplicationOptions {
  /** Application name, used in scope names and diagnostics. */
  readonly name: string;
  /**
   * Modules in binding order. Their registrations commit in this order, and
   * hosted services start in the flattened declaration order.
   */
  readonly modules: readonly ModuleDefinition[];
  /** Shutdown policy. Defaults to a 3000 ms budget. */
  readonly shutdown?: { readonly timeoutMs?: number } | undefined;
  /** Services needed by the extension API factory, if declared. */
  readonly exportDependencies?: ServiceMap;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 3_000;

/**
 * Tokens the Application registers itself rather than a module.
 *
 * Named once because two things need the same list: preflight, which must not
 * report a module injecting one of these as depending on nothing, and
 * `describePlan`, which reports what is injectable without being declared.
 * Adding a framework service means adding it here.
 */
export const FRAMEWORK_SERVICES: readonly ServiceToken<unknown>[] = Object.freeze([
  Notifications,
  QuickInput,
  Localization,
  Editors,
  Webviews,
  Secrets,
  StatusBar,
  Commands,
  FileWatchers,
  Workspace,
  Clipboard,
  Operations,
  Log,
  LogChannel,
]);

/**
 * Everything the container will be able to resolve.
 *
 * `services` is only the part a module registered directly. The framework
 * builds a descriptor for each declared setting, storage, secret and UI item
 * too, and synthesises its own services on top — all resolvable, none of them
 * in `services`. One missing entry here makes preflight reject a perfectly
 * valid application.
 */
export function resolvableTokens(
  plan: Pick<
    ApplicationPlan,
    | 'services'
    | 'settings'
    | 'storage'
    | 'secrets'
    | 'statusBarItems'
    | 'languageStatusItems'
    | 'treeViews'
    | 'webviewViews'
  >
): ReadonlySet<ServiceToken<unknown>> {
  return new Set<ServiceToken<unknown>>([
    ...plan.services.map((service) => service.token),
    ...plan.settings.map((registration) => registration.token),
    ...plan.storage.map((registration) => registration.token),
    ...plan.secrets.map((registration) => registration.token),
    ...plan.statusBarItems.map((item) => item.token),
    ...plan.languageStatusItems.map((item) => item.token),
    ...plan.treeViews.flatMap((view) => view.token ?? []),
    ...plan.webviewViews.flatMap((view) => view.token ?? []),
    ...FRAMEWORK_SERVICES,
  ]);
}

/**
 * The service-graph validator names its findings in its own vocabulary; here
 * they join the rest of preflight's, so a reader of `problems` sees one.
 */
const SERVICE_GRAPH_CODES: Readonly<Record<ServiceGraphIssueCode, string>> = {
  'duplicate-token': 'SERVICE_DUPLICATE',
  'missing-dependency': 'SERVICE_MISSING_DEPENDENCY',
  'circular-dependency': 'SERVICE_CIRCULAR_DEPENDENCY',
  'captive-dependency': 'SERVICE_CAPTIVE_DEPENDENCY',
};

/**
 * How the uniqueness check reads one kind of declaration.
 *
 * The kinds differ only in what these columns say, so a kind is one row in
 * `compileApplication` rather than a loop of its own.
 */
interface UniqueRule<T> {
  /** Reported for each declaration that repeats an identity an earlier one took. */
  readonly code: string;
  /** Names one declaration in a message: `Tree view "sample.tree"`. */
  readonly name: (item: T) => string;
  /** What the problem is about. Also the identity, unless `identity` is given. */
  readonly subject: (item: T) => string;
  /** The identity, where the subject alone does not make one. */
  readonly identity?: (item: T) => string;
  /** The declaring module, for the kinds that record it. */
  readonly moduleId?: (item: T) => string;
  /** The message, for a kind that names both declarations. */
  readonly message?: (name: string, item: T, first: T) => string;
  /** One more rule, for the declaration that keeps the identity. */
  readonly also?: (item: T) => PreflightProblem | undefined;
}

/**
 * Reports every declaration that repeats an identity.
 *
 * The first declaration keeps the identity and every later one is reported
 * against it. A repeat is reported as a repeat and nothing else: `also` runs
 * only for the declaration that kept the identity.
 */
function reportRepeated<T>(
  problems: PreflightProblem[],
  items: readonly T[],
  rule: UniqueRule<T>
): void {
  const first = new Map<string, T>();
  for (const item of items) {
    const identity = (rule.identity ?? rule.subject)(item);
    const earlier = first.get(identity);
    if (earlier !== undefined) {
      const name = rule.name(item);
      problems.push({
        code: rule.code,
        subject: rule.subject(item),
        ...(rule.moduleId === undefined ? {} : { moduleId: rule.moduleId(item) }),
        message: rule.message?.(name, item, earlier) ?? `${name} is registered more than once.`,
      });
      continue;
    }
    first.set(identity, item);

    const problem = rule.also?.(item);
    if (problem !== undefined) {
      problems.push(problem);
    }
  }
}

/** What every declaration that takes services records about itself. */
interface Injecting {
  readonly dependencies: ServiceMap;
  readonly moduleId?: string;
}

/**
 * Reports every token a declaration injects that nothing registers.
 *
 * Commands, hosted services and the rest take dependencies too, and those
 * tokens are not part of the service-to-service graph.
 */
function reportUnregistered<T extends Injecting>(
  problems: PreflightProblem[],
  registered: ReadonlySet<ServiceToken<unknown>>,
  items: readonly T[],
  name: (item: T) => string
): void {
  for (const item of items) {
    for (const [injectedAs, token] of Object.entries(item.dependencies)) {
      if (!registered.has(token)) {
        const owner = item.moduleId === undefined ? '' : ` in module "${item.moduleId}"`;
        problems.push({
          code: 'DEPENDENCY_UNREGISTERED',
          subject: token.id,
          ...(item.moduleId === undefined ? {} : { moduleId: item.moduleId }),
          message:
            `${name(item)}${owner} depends on "${token.id}" as ` +
            `"${injectedAs}", but nothing registers that token.`,
        });
      }
    }
  }
}

/**
 * Compiles modules into an immutable plan, reporting every definition-time
 * problem it can find before a single platform registration happens.
 *
 * Runs at definition time, so it can be exercised in a plain unit test with no
 * extension host involved.
 *
 * Module definitions are expected to come from `defineModule`, which already
 * freezes their entries. This compiler snapshots the module list and every
 * flattened plan collection; it does not mutate caller-owned definitions.
 *
 * @throws {@link PreflightError} listing every problem found. No partial plan
 * is returned and no module callback is run by this function. Each problem
 * carries one of these codes:
 *
 * - `MODULE_DUPLICATE` — a module appears twice in the list
 * - `COMMAND_HANDLER_CONFLICT` — two handlers for one command id
 * - `HOSTED_SERVICE_DUPLICATE`, `HOSTED_SERVICE_EMPTY` — a hosted service id
 *   declared twice, or one declaring neither `start`, `run` nor `stop`
 * - `SETTINGS_SECTION_DUPLICATE`, `STORAGE_KEY_DUPLICATE`, `SECRET_KEY_DUPLICATE`
 * - `STORAGE_SYNCABLE_WORKSPACE` — `syncable` on a workspace-scoped key,
 *   which VS Code never syncs
 * - `FILE_WATCHER_DUPLICATE`, `EDITOR_WATCHER_DUPLICATE`,
 *   `STATUS_BAR_ITEM_DUPLICATE`, `LANGUAGE_STATUS_ITEM_DUPLICATE`,
 *   `TREE_VIEW_DUPLICATE`, `WEBVIEW_VIEW_DUPLICATE`,
 *   `WEBVIEW_RESTORER_DUPLICATE`, `RAW_REGISTRATION_DUPLICATE`
 * - `SERVICE_DUPLICATE`, `SERVICE_MISSING_DEPENDENCY`,
 *   `SERVICE_CIRCULAR_DEPENDENCY`, `SERVICE_CAPTIVE_DEPENDENCY` — the service
 *   graph; a cycle and a captive dependency carry the `path` they were found on
 * - `DEPENDENCY_UNREGISTERED` — a command, hosted service, watcher, view or
 *   raw registration injects a token nothing registers
 *
 * @example
 * ```ts
 * const plan = compileApplication({
 *   name: 'sample',
 *   modules: [coreModule, projectsModule],
 * });
 * ```
 */
export function compileApplication(options: CompileApplicationOptions): ApplicationPlan {
  const problems: PreflightProblem[] = [];

  for (const [index, module] of options.modules.entries()) {
    declared(module, `Module ${index + 1} of ${options.modules.length} in "${options.name}"`);
  }

  const services = options.modules.flatMap((module) => module.services);
  const commands = options.modules.flatMap((module) => module.commands);
  const textEditorCommands = options.modules.flatMap((module) => module.textEditorCommands);
  const hostedServices = options.modules.flatMap((module) => module.hostedServices);
  const settings = options.modules.flatMap((module) => module.settings);
  const storage = options.modules.flatMap((module) => module.storage);
  const secrets = options.modules.flatMap((module) => module.secrets);
  const fileWatchers = options.modules.flatMap((module) => module.fileWatchers);
  const editorWatchers = options.modules.flatMap((module) => module.editorWatchers);
  const statusBarItems = options.modules.flatMap((module) => module.statusBarItems);
  const languageStatusItems = options.modules.flatMap((module) => module.languageStatusItems);
  const treeViews = options.modules.flatMap((module) => module.treeViews);
  const webviewViews = options.modules.flatMap((module) => module.webviewViews);
  const webviewSerializers = options.modules.flatMap((module) => module.webviewSerializers);
  const rawRegistrations = options.modules.flatMap((module) => module.rawRegistrations);

  // One namespace: a text editor command and a plain command with the same id
  // clash in VS Code exactly like two plain commands do.
  const allCommands = [...commands, ...textEditorCommands];

  // What has to be unique, one row per kind. Problems are reported in row
  // order, so moving a row reorders `PreflightError.problems`.
  reportRepeated(problems, options.modules, {
    code: 'MODULE_DUPLICATE',
    name: (module) => `Module "${module.id}"`,
    subject: (module) => module.id,
    moduleId: (module) => module.id,
  });
  reportRepeated(problems, fileWatchers, {
    code: 'FILE_WATCHER_DUPLICATE',
    name: (watcher) => `File watcher "${watcher.id}"`,
    subject: (watcher) => watcher.id,
    moduleId: (watcher) => watcher.moduleId,
  });
  reportRepeated(problems, editorWatchers, {
    code: 'EDITOR_WATCHER_DUPLICATE',
    name: (watcher) => `Editor watcher "${watcher.id}"`,
    subject: (watcher) => watcher.id,
    moduleId: (watcher) => watcher.moduleId,
  });
  reportRepeated(problems, statusBarItems, {
    code: 'STATUS_BAR_ITEM_DUPLICATE',
    name: (item) => `Status bar item "${item.id}"`,
    subject: (item) => item.id,
  });
  reportRepeated(problems, languageStatusItems, {
    code: 'LANGUAGE_STATUS_ITEM_DUPLICATE',
    name: (item) => `Language status item "${item.id}"`,
    subject: (item) => item.id,
  });
  reportRepeated(problems, treeViews, {
    code: 'TREE_VIEW_DUPLICATE',
    name: (view) => `Tree view "${view.id}"`,
    subject: (view) => view.id,
    moduleId: (view) => view.moduleId,
  });
  reportRepeated(problems, webviewSerializers, {
    code: 'WEBVIEW_RESTORER_DUPLICATE',
    name: (serializer) => `Webview panel restorer "${serializer.viewType}"`,
    subject: (serializer) => serializer.viewType,
    moduleId: (serializer) => serializer.moduleId,
  });
  reportRepeated(problems, webviewViews, {
    code: 'WEBVIEW_VIEW_DUPLICATE',
    name: (view) => `Webview view "${view.id}"`,
    subject: (view) => view.id,
    moduleId: (view) => view.moduleId,
  });
  reportRepeated(problems, storage, {
    code: 'STORAGE_KEY_DUPLICATE',
    name: (registration) => `Storage key "${registration.key}" (${registration.scope})`,
    subject: (registration) => registration.key,
    // The same key in the other scope is a different value.
    identity: (registration) => `${registration.scope}:${registration.key}`,
    also: (registration) =>
      registration.syncable === true && registration.scope !== 'global'
        ? {
            code: 'STORAGE_SYNCABLE_WORKSPACE',
            subject: registration.key,
            message:
              `Storage key "${registration.key}" declares syncable but is workspace-scoped; ` +
              'workspaceState is never synced.',
          }
        : undefined,
  });
  // A read may move a legacy key and delete it. Reserve every such name
  // in the same scope as its owner, regardless of declaration order.
  const reserved = new Map(storage.map((entry) => [`${entry.scope}:${entry.key}`, entry.key]));
  for (const entry of storage) {
    if (entry.options.legacyKeys === undefined) continue;
    for (const key of new Set(entry.options.legacyKeys)) {
      const id = `${entry.scope}:${key}`;
      const owner = reserved.get(id);
      if (owner !== undefined) {
        problems.push({
          code: 'STORAGE_LEGACY_KEY_CONFLICT',
          subject: key,
          message: `Legacy key "${key}" of "${entry.key}" is already used by "${owner}" in ${entry.scope} storage.`,
        });
      } else {
        reserved.set(id, entry.key);
      }
    }
  }
  reportRepeated(problems, secrets, {
    code: 'SECRET_KEY_DUPLICATE',
    name: (registration) => `Secret key "${registration.key}"`,
    subject: (registration) => registration.key,
  });
  reportRepeated(problems, rawRegistrations, {
    code: 'RAW_REGISTRATION_DUPLICATE',
    name: (registration) => `Raw registration "${registration.id}"`,
    subject: (registration) => registration.id,
    moduleId: (registration) => registration.moduleId,
  });
  reportRepeated(problems, settings, {
    code: 'SETTINGS_SECTION_DUPLICATE',
    name: (registration) => `Settings section "${registration.section}"`,
    subject: (registration) => registration.section,
  });
  reportRepeated(problems, allCommands, {
    code: 'COMMAND_HANDLER_CONFLICT',
    name: (command) => `Command "${command.contract.descriptor.id}"`,
    subject: (command) => command.contract.descriptor.id,
    moduleId: (command) => command.moduleId,
    message: (name, command, first) =>
      `${name} has handlers in both "${first.moduleId}" and "${command.moduleId}". ` +
      'VS Code allows only one handler per command id.',
  });
  reportRepeated(problems, hostedServices, {
    code: 'HOSTED_SERVICE_DUPLICATE',
    name: (hostedService) => `Hosted service "${hostedService.id}"`,
    subject: (hostedService) => hostedService.id,
    moduleId: (hostedService) => hostedService.moduleId,
    message: (name, hostedService, first) =>
      `${name} is registered in both "${first.moduleId}" and "${hostedService.moduleId}".`,
    also: (hostedService) =>
      hostedService.start === undefined &&
      hostedService.run === undefined &&
      hostedService.stop === undefined
        ? {
            code: 'HOSTED_SERVICE_EMPTY',
            subject: hostedService.id,
            moduleId: hostedService.moduleId,
            message: `Hosted service "${hostedService.id}" declares no start, run or stop.`,
          }
        : undefined,
  });

  const registered = resolvableTokens({
    services,
    settings,
    storage,
    secrets,
    statusBarItems,
    languageStatusItems,
    treeViews,
    webviewViews,
  });

  // The graph is checked against the same set. A service that injects a
  // declared storage or a framework token is ordinary, and the module-registered
  // descriptors alone cannot see either.
  for (const issue of validateServiceGraph(services, { provided: registered })) {
    problems.push({
      code: SERVICE_GRAPH_CODES[issue.code],
      subject: issue.tokenId,
      moduleId: issue.moduleId,
      path: issue.path,
      message: issue.message,
    });
  }

  // What injects services, one row per kind. Reported in row order as well.
  const injects = <T extends Injecting>(items: readonly T[], name: (item: T) => string): void => {
    reportUnregistered(problems, registered, items, name);
  };
  injects(allCommands, (command) => `Command "${command.contract.descriptor.id}"`);
  injects(hostedServices, (hostedService) => `Hosted service "${hostedService.id}"`);
  injects(rawRegistrations, (registration) => `Raw registration "${registration.id}"`);
  injects(fileWatchers, (watcher) => `File watcher "${watcher.id}"`);
  injects(editorWatchers, (watcher) => `Editor watcher "${watcher.id}"`);
  injects(treeViews, (view) => `Tree view "${view.id}"`);
  injects(webviewViews, (view) => `Webview view "${view.id}"`);
  injects(webviewSerializers, (serializer) => `Webview panel restorer "${serializer.viewType}"`);

  const exportDependencies =
    options.exportDependencies === undefined
      ? undefined
      : snapshotTokens(
          options.exportDependencies,
          (name) => `The API of "${options.name}" injects "${name}", which`
        );
  if (exportDependencies !== undefined) {
    injects([{ dependencies: exportDependencies }], () => 'The extension API');
  }
  if (problems.length > 0) {
    throw new PreflightError(problems);
  }

  return Object.freeze({
    name: options.name,
    ...(exportDependencies === undefined ? {} : { exportDependencies }),
    modules: Object.freeze([...options.modules]),
    services: Object.freeze(services),
    commands: Object.freeze(commands),
    textEditorCommands: Object.freeze(textEditorCommands),
    hostedServices: Object.freeze(hostedServices),
    settings: Object.freeze(settings),
    storage: Object.freeze(storage),
    secrets: Object.freeze(secrets),
    fileWatchers: Object.freeze(fileWatchers),
    editorWatchers: Object.freeze(editorWatchers),
    statusBarItems: Object.freeze(statusBarItems),
    languageStatusItems: Object.freeze(languageStatusItems),
    treeViews: Object.freeze(treeViews),
    webviewViews: Object.freeze(webviewViews),
    webviewSerializers: Object.freeze(webviewSerializers),
    rawRegistrations: Object.freeze(rawRegistrations),
    shutdown: Object.freeze({
      timeoutMs: options.shutdown?.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    }),
  });
}
