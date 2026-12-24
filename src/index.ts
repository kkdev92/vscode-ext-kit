/**
 * @packageDocumentation
 * Public extension-host surface of vscode-ext-kit.
 *
 * Start with `defineModule` to declare one cohesive feature, then pass those
 * modules to `defineExtension` and re-export its `activate`/`deactivate`
 * properties from the extension entry point. Handlers receive an
 * `OperationContext` and explicitly declared injected services; tests run the
 * resulting `app.plan` with the `./testing` entry point. That route preserves
 * preflight, dependency validation, resource ownership and one shutdown path.
 *
 * What is deliberately *not* here is anything that would be a second way to
 * reach something already exported. `defineExtension` compiles the plan, builds
 * every capability and owns the lifecycle, so the application constructors, the
 * `createVSCode*Capability` factories, the scope constructors and the host state
 * machine stay internal — exporting them would offer a second way to start an
 * application, one that skips the parts the first way guarantees.
 *
 * The same rule excludes a free function beside every token: `showInfo` next to
 * `Notifications`, `createTypedStorage` next to `defineStorage`. Each ability is
 * reachable exactly once, through a declaration or an injected token, so there
 * is never a question of which of two spellings is the right one.
 *
 * Extension-host feature code should import from this barrel. The vscode-free
 * helpers — `./timing`, `./retry`,
 * `./format` — are *also* their own subpaths, for a webview bundle, which cannot
 * import this module at all: it reaches `defineExtension` and therefore
 * `vscode`, which a browser build cannot resolve. Extension-host code should not
 * have to know that. The test surface is `./testing`, and the browser half of
 * the webview RPC is `./webview-client`. The root barrel is intentionally not
 * browser-safe because it includes `defineExtension` and therefore the real
 * `vscode` adapter.
 *
 * If the framework does not cover an API, use a module's managed raw
 * registration and put every registration/resource returned by VS Code into
 * the supplied scopes. That keeps declared dependencies visible to preflight
 * and cleanup inside the application lifecycle. A direct `vscode` import
 * outside that boundary is invisible to the Test Host and needs its own
 * Extension Host coverage.
 *
 * @groupDescription Declarations
 * What an extension is put together from. `defineModule` declares one feature
 * and `defineExtension` turns the modules into `activate` and `deactivate`. The
 * others are handed to a module's builder, or name a service a module provides.
 *
 * @groupDescription Injection tokens
 * What a handler or a service names in `inject`. A handler's `context` also
 * has six of the services without declaring them: `notify`, `ask`, `l10n`,
 * `editors`, `commands` and `status`.
 *
 * @showGroups
 */

// --- Application declarations and the single production entry point -------
export { defineExtension } from './vscode/foundation/extension.js';
export type {
  DefineExtensionOptions,
  ExtensionApplication,
  ExtensionExports,
} from './vscode/foundation/extension.js';

export { defineModule } from './foundation/modules/definition.js';
export type {
  CommandCollection,
  DefineModuleOptions,
  EditorWatcherCollection,
  FileWatcherCollection,
  HostedServiceCollection,
  LanguageStatusCollection,
  ModuleBuilder,
  ModuleDefinition,
  RawRegistrationCollection,
  SecretCollection,
  ServiceCollection,
  SettingsCollection,
  StatusBarCollection,
  StorageCollection,
  TreeViewCollection,
  WebviewCollection,
} from './foundation/modules/definition.js';
export { ModuleCompatibility } from './foundation/modules/compatibility.js';
export type { ModuleRequirements } from './foundation/modules/compatibility.js';
export type { ApplicationPlan } from './foundation/application/plan.js';
// A compiled plan as JSON: what the extension registers, for a review, a diff
// or a tool. Nothing callable crosses the boundary.
export { describePlan } from './foundation/application/describe.js';
export type {
  ApplicationPlanDescription,
  CommandDescription,
  EditorWatcherDescription,
  FileWatcherDescription,
  HostedServiceDescription,
  LanguageStatusItemDescription,
  ModuleDescription,
  RegistrationDescription,
  SecretDescription,
  ServiceDescription,
  SettingDescription,
  SettingsSectionDescription,
  StatusBarItemDescription,
  StorageDescription,
} from './foundation/application/describe.js';
export type { HostDiagnostic } from './foundation/hosting/application-host.js';

// --- Explicit dependency injection ----------------------------------------
export { serviceToken } from './foundation/services/token.js';
export type { Injected, ServiceMap, ServiceOf, ServiceToken } from './foundation/services/token.js';
export { ServiceLifetime } from './foundation/services/descriptors.js';
export type { ServiceResolver } from './foundation/services/container.js';

// --- Commands -------------------------------------------------------------
export { defineCommandContract } from './foundation/commands/contract.js';
export type {
  ArgumentsValidator,
  CommandContract,
  CommandContractOptions,
  StandardSchemaLike,
  ValidationIssue,
  ValidationResult,
  Validator,
} from './foundation/commands/contract.js';
export type { CommandExecutor } from './foundation/commands/binder.js';
export type { WhileRunning } from './foundation/commands/overlap.js';
// Calling a command, as opposed to registering one.
export { Commands } from './capabilities/commands/commands.js';
export type { CommandsService } from './capabilities/commands/commands.js';

// --- Per-operation context, logging and resource ownership -----------------
export type { OperationContext } from './foundation/operations/context.js';
// How work that did not start in a handler comes by a context of its own.
export { Operations } from './foundation/operations/service.js';
export type { OperationsService, RunTaskOptions } from './foundation/operations/service.js';
export type {
  OperationProgress,
  OperationProgressOptions,
  ProgressStep,
  StepsOutcome,
} from './foundation/operations/progress.js';
export type {
  LogEntry,
  LogFields,
  Logger,
  LogSink,
  LogThreshold,
} from './foundation/logging/logger.js';
// For a service, which has no operation to take `context.logger` from.
export { Log } from './foundation/logging/token.js';
// For an extension's own log-level setting, which can only quiet the channel.
export { filterLogger } from './foundation/logging/logger.js';
// For a command that shows the log, or a message that offers it.
export { LogChannel } from './capabilities/ui/log-channel.js';
export type { LogChannelService } from './capabilities/ui/log-channel.js';
export type { ResourceScope } from './foundation/resources/resource-scope.js';
export type {
  Registration,
  RegistrationScope,
  ScopeInspection,
} from './foundation/resources/registration-scope.js';

// --- Background lifetime and the managed raw-API escape hatch --------------
export type {
  HostedServiceContext,
  HostedServiceStopContext,
} from './foundation/hosted-services/definition.js';
export type { RawRegistrationContext } from './foundation/raw/definition.js';

// --- Settings -------------------------------------------------------------
export {
  defineSettings,
  setting,
  SettingContributionScope,
  SettingsValidationPolicy,
} from './foundation/settings/definition.js';
export type {
  DefineSettingsOptions,
  SettingSpec,
  SettingSpecs,
  SettingValueType,
  SettingsDefinition,
  SettingsValues,
} from './foundation/settings/definition.js';
export type {
  SettingsAccessor,
  SettingsChangeEvent,
  SettingsSnapshot,
} from './foundation/settings/accessor.js';
export { SettingsTarget } from './foundation/platform/ports.js';
export type { SettingsInspection, SettingsScope } from './foundation/platform/ports.js';

// --- Storage and secrets --------------------------------------------------
export { defineStorage, defineSecret } from './capabilities/storage/definition.js';
export type {
  DefineSecretOptions,
  DefineStorageOptions,
  SecretDefinition,
  StorageDefinition,
  StorageScope,
} from './capabilities/storage/definition.js';
export type {
  StorageIssue,
  StorageOptions,
  TypedStorage,
} from './capabilities/storage/typed-storage.js';
export { Secrets } from './capabilities/secrets/secrets.js';
export type { SecretAccessor, SecretStore } from './capabilities/secrets/secrets.js';

// --- File watching --------------------------------------------------------
export type {
  FileWatcherEvent,
  FileWatcherOptions,
  ManagedFileWatcher,
  WatchPattern,
} from './capabilities/workspace/filewatcher.js';
// For a pattern only known at runtime — a file the user picked. Declared globs
// belong in `module.fileWatchers.add`.
export { FileWatchers } from './capabilities/workspace/watch-service.js';
export type { FileWatcherService } from './capabilities/workspace/watch-service.js';
// For a setting that names a folder inside the workspace.
export { checkRelativePath } from './capabilities/workspace/relative-path.js';
export type { RelativePathProblem } from './capabilities/workspace/relative-path.js';
// The open folders, and where a resource sits among them.
export { Workspace } from './capabilities/workspace/workspace.js';
export type { WorkspaceService } from './capabilities/workspace/workspace.js';

// --- Clipboard ------------------------------------------------------------
export { Clipboard } from './capabilities/clipboard/clipboard.js';
export type { ClipboardService } from './capabilities/clipboard/clipboard.js';

// --- UI services resolved through declared dependency tokens ---------------
export { Notifications } from './capabilities/ui/notifications.js';
export type {
  ConfirmOptions,
  NotificationService,
  NotifyAction,
  NotifyOptions,
  NotifyWithoutWaitingOptions,
} from './capabilities/ui/notifications.js';
export { plainText } from './capabilities/ui/plain-text.js';
export { QuickInput } from './capabilities/ui/quick-input-service.js';
export type { QuickInputService } from './capabilities/ui/quick-input-service.js';
export { toPickButton, toPickItem, toPickSeparator } from './capabilities/ui/quick-input.js';
export { PickButtonLocation } from './foundation/platform/ports.js';
export type {
  InputTextOptions,
  PickButtonOptions,
  PickItem,
  PickItemDisplay,
  PickOptions,
  PickSeparator,
} from './capabilities/ui/quick-input.js';
export { Localization } from './capabilities/l10n/localization.js';
export type { LocalizationService } from './capabilities/l10n/localization.js';
export { Editors } from './capabilities/editor/editor.js';
export type {
  ActiveEditor,
  DocumentChange,
  DocumentLocation,
  EditorService,
  EditStage,
  OpenDocument,
  SelectionChange,
} from './capabilities/editor/editor.js';
export type {
  EditorWatcherEvent,
  EditorWatcherEventType,
  EditorWatcherOptions,
} from './capabilities/editor/editor-watcher.js';
export { Webviews } from './capabilities/views/webview/host.js';
export type {
  ManagedWebview,
  ManagedWebviewPanel,
  ManagedWebviewRpc,
  OpenPanelOptions,
  WebviewService,
} from './capabilities/views/webview/host.js';

// --- UI contributions owned by a module/application plan -------------------
export { defineLanguageStatusItem, defineStatusBarItem } from './capabilities/ui/definition.js';
export type {
  DefineLanguageStatusItemOptions,
  DefineStatusBarItemOptions,
} from './capabilities/ui/definition.js';
export type {
  ManagedStatusBarItem,
  StatusBarItemOptions,
  StatusBarItemUpdate,
} from './capabilities/ui/statusbar.js';
export { StatusBar } from './capabilities/ui/status-bar-service.js';
export type { StatusBarService } from './capabilities/ui/status-bar-service.js';
export type {
  LanguageStatusItemOptions,
  LanguageStatusItemSeverity,
  LanguageStatusItemUpdate,
  ManagedLanguageStatusItem,
} from './capabilities/ui/language-status.js';

// --- The wizard -----------------------------------------------------------
export { WizardStepError, inputStep, quickpickStep } from './capabilities/ui/wizard.js';
export type {
  InputStepConfig,
  QuickPickStepConfig,
  StepDefinition,
  StepOutcome,
  StepRunContext,
  WizardBuilder,
  WizardRunOptions,
  WizardStepPhase,
} from './capabilities/ui/wizard.js';

// --- Editing text ---------------------------------------------------------
export type {
  NewTextDocument,
  ShowDocumentOptions,
  TextContentChange,
  TextEdit,
  TextEditOptions,
  TextPosition,
  TextRange,
  WorkspaceEditOptions,
  WorkspaceTextEdit,
} from './foundation/platform/ports.js';

// --- Tree views -----------------------------------------------------------
// A tree view the extension goes on using: its declaration, and what its token
// injects.
export { defineTreeView } from './capabilities/views/definition.js';
export type { DefineTreeViewOptions, TreeViewDefinition } from './capabilities/views/definition.js';
export type { ManagedTreeView } from './capabilities/views/tree-view.js';
export type { InjectedTreeDragAndDrop } from './foundation/modules/definition.js';
export type {
  TreeRevealOptions,
  TreeViewFields,
  ViewBadge,
  ViewFields,
  ViewShowOptions,
} from './foundation/platform/ports.js';
export {
  BaseTreeDataProvider,
  LOAD_MORE_ID,
  SimpleTreeDataProvider,
  withPagination,
} from './capabilities/views/tree.js';
export type {
  AddItemOptions,
  PaginationOptions,
  TreeCheckboxChange,
  TreeDragAndDropOptions,
  TreeItemData,
} from './capabilities/views/tree.js';
export { TreeItemChecked, TreeItemCollapsible } from './foundation/platform/ports.js';
export type { TreeItemIcon, TreeViewOptionsLike } from './foundation/platform/ports.js';

// --- Webviews -------------------------------------------------------------
export { createWebviewRpc } from './capabilities/views/webview/rpc.js';
export type {
  WebviewRpc,
  WebviewRpcRequestOptions,
  WebviewRpcSchema,
} from './capabilities/views/webview/rpc.js';
export {
  createWebviewHtml,
  escapeHtml,
  generateCSP,
  generateNonce,
} from './capabilities/views/webview/html.js';
export type { CSPOptions } from './capabilities/views/webview/html.js';
// The messages of a page, with the checks on what it sends.
export { defineWebviewProtocol } from './capabilities/views/webview/messages.js';
export type {
  WebviewProtocol,
  WebviewProtocolChecks,
  WebviewSavedState,
} from './capabilities/views/webview/messages.js';
// A webview view the extension goes on using: its declaration, and what its
// token injects.
export { defineWebviewView } from './capabilities/views/webview/definition.js';
export type {
  DefineWebviewViewOptions,
  WebviewViewDefinition,
} from './capabilities/views/webview/definition.js';
export type {
  ManagedWebviewView,
  WebviewViewResolveContext,
} from './capabilities/views/webview/view.js';
export type {
  WebviewContentOptions,
  WebviewPanelFields,
  WebviewPanelIcon,
  WebviewPanelRequest,
  WebviewPanelViewState,
  WebviewViewRequest,
} from './foundation/platform/ports.js';

// --- Results and validation -----------------------------------------------
export { err, mapResult, mapResultErr, ok, unwrap, unwrapOr } from './capabilities/core/result.js';
export type { Result } from './capabilities/core/result.js';
export { s, validateSchema } from './capabilities/core/schema.js';
export type {
  Infer,
  InferTuple,
  NumberOptions,
  SchemaIssue,
  SchemaResult,
  StandardSchemaV1,
  StringOptions,
} from './capabilities/core/schema.js';

// --- Errors ---------------------------------------------------------------
export {
  ErrorKind,
  FrameworkError,
  classifyError,
  isCancellation,
  userError,
  validationError,
} from './foundation/operations/errors.js';
export type { FrameworkErrorOptions } from './foundation/operations/errors.js';
// Thrown by `defineExtension` at import time and by `activate` when the host
// fails a requirement. Exported so it can be recognised with `instanceof` and
// its `problems` read as data rather than parsed out of the message.
export { PreflightError } from './foundation/internal/errors.js';
export type { PreflightProblem } from './foundation/internal/errors.js';
export { OperationCancelledError } from './foundation/operations/cancellation.js';
export { RetryExhaustedError } from './capabilities/std/retry.js';
export { TimeoutError } from './capabilities/std/timing.js';

// --- Timing, retry and formatting -----------------------------------------
// Also on `./timing`, `./retry` and `./format`. Those exist for a webview
// bundle, which cannot import this barrel at all — it reaches `defineExtension`
// and therefore `vscode`, which a browser build cannot resolve. Extension-host
// code has no such problem and should not have to know which subpath a helper
// lives in, least of all when `TimeoutError` and `RetryExhaustedError` are
// already here and only the functions that throw them were somewhere else.
export {
  debounce,
  measureTime,
  throttle,
  withTimeout,
  withTiming,
} from './capabilities/std/timing.js';
export type {
  DebounceOptions,
  DebouncedFunction,
  ThrottleOptions,
  ThrottledFunction,
  TimeoutOperation,
  TimingOptions,
  TimingResult,
  WithTimeoutOptions,
} from './capabilities/std/timing.js';
export { retry } from './capabilities/std/retry.js';
export type { RetryContext, RetryJitter, RetryOptions } from './capabilities/std/retry.js';
export {
  formatDateFor,
  formatNumberFor,
  formatRelativeTimeFor,
  getOrCreateCached,
  pluralFor,
} from './capabilities/l10n/format.js';
export type {
  DateFormatOptions,
  NumberFormatOptions,
  PluralForms,
  RelativeTimeUnit,
} from './capabilities/l10n/format.js';

// --- Disposal -------------------------------------------------------------
export { DisposableCollection, createScope } from './capabilities/core/disposable.js';

// --- Where the host is running --------------------------------------------
export { UiKind } from './foundation/platform/ports.js';
export type { HostEnvironment, ResourceUri, WatchedUri } from './foundation/platform/ports.js';

// --- Types that public signatures name ---------------------------------------
// A consumer handed one of these should be able to write its type. They are
// the contracts behind existing exports, not another way to reach anything.
export type {
  AccessibilityInformationLike,
  CommandLike,
  CommandLinkLike,
  LanguageFilterLike,
  LanguageSelectorLike,
  MarkdownLike,
  NotificationSeverity,
  PlatformRegistration,
  ProgressArea,
  ProgressLocationLike,
  ProgressReporterLike,
  QuickInputButtonLike,
  QuickInputCapability,
  QuickPickItemLike,
  RelativePatternLike,
  TooltipLike,
  TreeDataSource,
  TreeDragAndDrop,
  TreeItemLike,
  WorkspaceFolderLike,
} from './foundation/platform/ports.js';
export type { DisposableLike } from './capabilities/core/disposable.js';
// What `defineStatusBarItem` and `defineLanguageStatusItem` return.
export type { StatusBarItemDefinition } from './capabilities/ui/definition.js';
export type { LanguageStatusItemDefinition } from './capabilities/ui/definition.js';
export type { CommandDescriptor } from './foundation/commands/contract.js';
export type { SchemaPathSegment } from './capabilities/core/schema.js';
export type { RememberedChoice } from './capabilities/ui/notifications.js';
export type { Emitter } from './foundation/internal/emitter.js';
// Why an operation was cancelled and what kind of ingress started it: both are
// read off values existing exports hand out (`OperationCancelledError.reason`,
// `OperationContext.kind`), so both the constants and the types are here.
export { CancellationReason } from './foundation/operations/cancellation.js';
export { OperationKind } from './foundation/operations/context.js';
export type { SubscriptionsHost } from './capabilities/core/disposable.js';
export type { WebviewLike } from './capabilities/views/webview/rpc.js';
export type { WebviewCspSourceLike } from './capabilities/views/webview/html.js';
export type { DefineExtensionOptionsWithExports } from './vscode/foundation/extension.js';
export type { StandardSchemaResult } from './foundation/commands/contract.js';
export type { SettingBaseOptions } from './foundation/settings/definition.js';
