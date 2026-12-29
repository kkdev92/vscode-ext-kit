# Guide

Start with the [Notes example](https://github.com/kkdev92/vscode-ext-kit#quick-start)
or use the [VS Code API map](#coming-from-the-vs-code-api) to look up a familiar call.
CI compiles the marked TypeScript examples from the
[samples](https://github.com/kkdev92/vscode-ext-kit/tree/main/docs/samples)
and [starter](https://github.com/kkdev92/vscode-ext-kit/tree/main/examples/starter)
and checks the displayed code against each source file.

Links to GitHub open the latest source on `main`. The copy of this guide inside
the npm package describes the version you installed.

- [Package reference](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/index.md) · [CLI](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/cli.md) · [Troubleshooting](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/compatibility.md#troubleshooting)
- [Commands and services](#commands-and-services)
- [Existing projects](#existing-projects)
- [Coming from the VS Code API](#coming-from-the-vs-code-api)
- [Ambient services](#ambient-services)
- [Settings](#settings)
- [Storage and secrets](#storage-and-secrets)
- [Hosted services and file watchers](#hosted-services-and-file-watchers)
- [Workspace folders](#workspace-folders)
- [Clipboard](#clipboard)
- [Command arguments](#command-arguments)
- [A command that is already running](#a-command-that-is-already-running)
- [Text editor commands](#text-editor-commands)
- [Documents](#documents)
- [Editor and document events](#editor-and-document-events)
- [UI](#ui)
- [Translations](#translations)
- [Views: trees and webviews](#views-trees-and-webviews)
- [Testing](#testing)
- [Diagnostics](#diagnostics)
- [Keeping package.json honest](#keeping-packagejson-honest)
- [The escape hatch](#the-escape-hatch)
- [Publishing an API](#publishing-an-api)

## Commands and services

These two files illustrate a shared project index. The example uses a counter
in place of a file scan. One command reads it and another updates it while
checking a cancellation signal. For a complete project, use the
[Notes starter](https://github.com/kkdev92/vscode-ext-kit/tree/main/examples/starter).

Start with `extension.ts`.

<!-- sample: docs/samples/extension.ts -->

```ts
import { defineExtension } from '@kkdev92/vscode-ext-kit';

import { CountProjects, projectsModule } from './commands-and-services.js';

// Preflight runs here, at import time: duplicate ids, a missing service, a cycle
// or a captive dependency fail before VS Code is touched at all.
// Exported so a test can run this exact plan on fakes -- see testing.ts.
export const app = defineExtension({
  name: 'Sample',
  modules: [projectsModule],
});

// `activate` registers one synchronous failsafe on `context.subscriptions`;
// `deactivate` is the single cleanup path. Nothing else needs disposing by hand.
export const activate = app.activate;
export const deactivate = app.deactivate;

// Typed invocation from anywhere: the contract fixes the arguments and the
// result, and both the value and any rejection reach this caller.
export const countProjects = (): Promise<number> => app.commands.execute(CountProjects);
```

The second file is `commands-and-services.ts`, which defines the module.

<!-- sample: docs/samples/commands-and-services.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  serviceToken,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';

// A service is an interface plus a token. The token carries the type, so a
// handler that injects it needs no cast. A token that nothing registers is an
// error as soon as the extension is imported, before any of it runs.
interface ProjectIndex {
  count(): number;
  rebuild(signal: AbortSignal): Promise<number>;
}
export const ProjectIndex = serviceToken<ProjectIndex>('sample.projectIndex');

// A command contract names the id once and fixes the argument and result types
// for every caller.
export const CountProjects = defineCommandContract<readonly [], number>({
  id: 'sample.countProjects',
});
export const Rebuild = defineCommandContract<readonly [force: boolean], number>({
  id: 'sample.rebuild',
});

export const projectsModule = defineModule('projects', (module) => {
  module.services.singleton(ProjectIndex, () => {
    let known = 0;
    return {
      count: () => known,
      rebuild: async (signal) => {
        // Cooperative cancellation: the operation's signal aborts on stop,
        // caller cancellation and timeout alike.
        for (let step = 0; step < 10 && !signal.aborted; step += 1) {
          known += 1;
        }
        return known;
      },
    };
  });

  module.commands.handle(CountProjects, {
    inject: { index: ProjectIndex },
    execute: (_context: OperationContext, _args, { index }) => index.count(),
  });

  module.commands.handle(Rebuild, {
    inject: { index: ProjectIndex },
    execute: async (context: OperationContext, [force], { index }) => {
      context.logger.info('rebuilding', { force });
      return index.rebuild(context.signal);
    },
  });
});
```

Declare both command IDs in `contributes.commands` in `package.json`. The Command
Palette passes no arguments. Keep `sample.countProjects` visible there and hide
`sample.rebuild` with a `menus.commandPalette` entry whose `when` is `"false"`.
Call `sample.rebuild` from code with its required boolean. See
[command arguments](#command-arguments) for runtime validation.

Service factories run synchronously. Put asynchronous setup in a
[hosted service](#hosted-services-and-file-watchers). A caller receives both
the command's result and any rejection. If users run a command from an Explorer
or editor context menu, report failures with `context.notify.error`.

## Existing projects

Review these settings when adding the kit to an existing extension.
The last row applies to projects that use Vitest.

| Where               | What                                                                                                                   | Without it                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsconfig.json`     | `"module": "Preserve"`, or `Node20`, `NodeNext`, or `ESNext` with `"moduleResolution": "bundler"`                      | TS1479: under `Node16` and `Node18`, a file that becomes CommonJS cannot import an ES module                                                      |
| `tsconfig.json`     | `"node"` in `types`, from `@types/node` — or `ESNext.Disposable` and one of `DOM` and `WebWorker` in `lib`             | TS2304 and TS2550: the public types name `AbortSignal` and `Symbol.dispose`. With `skipLibCheck` there is no error, and `context.signal` is `any` |
| the bundler         | one CommonJS file with this package in it and `vscode` left out: `format: 'cjs'` and `external: ['vscode']` in esbuild | `No "exports" main defined in …` as VS Code activates the extension: the package is ESM only                                                      |
| `vitest.config.mts` | `vscodeExtKitVitestConfig`, merged into your own configuration                                                         | `Cannot find package 'vscode'`: it exists only inside VS Code, and this package imports it as you do                                              |

The [starter](https://github.com/kkdev92/vscode-ext-kit/tree/main/examples/starter)
has all four settings. CI tests and bundles it against the packed package.
Continue with [Testing](#testing) to configure the Test Host.

## Coming from the VS Code API

Find the VS Code API in the left column and its counterpart in the right.
Use `module.` entries inside `defineModule` and `context.` entries in a handler.
The other names are injection tokens or exported helpers.

### Commands

| With `vscode`                        | Here                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `commands.registerCommand`           | `module.commands.handle`, for a `defineCommandContract`                            |
| `commands.registerTextEditorCommand` | `module.commands.handleTextEditor`                                                 |
| `commands.executeCommand`            | `Commands.invoke` for a contract of your own, `Commands.execute` for a platform id |
| the `setContext` command             | `Commands.execute`                                                                 |

The [commands and services example](#commands-and-services)
declares a contract and handles it, and [Command arguments](#command-arguments)
checks what a keybinding or a menu passes to one.
[A command that is already running](#a-command-that-is-already-running) says what a
second call does then. [Text editor commands](#text-editor-commands) has the second row,
and [UI](#ui) sets a context key with the last.

### Messages, input and progress

| With `vscode`                                                                           | Here                                                                                                         |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `window.showInformationMessage`, `window.showWarningMessage`, `window.showErrorMessage` | `Notifications.info`, `Notifications.warn`, `Notifications.error`; `Notifications.confirm` for a yes or a no |
| `window.showQuickPick`, `window.createQuickPick`                                        | `QuickInput.one`, `QuickInput.many`                                                                          |
| `window.showInputBox`, `window.createInputBox`                                          | `QuickInput.text`                                                                                            |
| several of those, one after another                                                     | `QuickInput.wizard`                                                                                          |
| `window.withProgress`                                                                   | `context.progress.run`, `context.progress.steps`                                                             |
| `window.setStatusBarMessage`                                                            | `StatusBar.flash`                                                                                            |
| `window.createStatusBarItem`                                                            | `module.statusBar.add`, for a `defineStatusBarItem`                                                          |
| `StatusBarItem.text`, `StatusBarItem.tooltip`, `StatusBarItem.backgroundColor`          | `ManagedStatusBarItem.update`, `ManagedStatusBarItem.set`, injected with the `token` of the definition       |
| `languages.createLanguageStatusItem`                                                    | `module.languageStatus.add`, for a `defineLanguageStatusItem`                                                |
| `LanguageStatusItem.text`, `LanguageStatusItem.detail`, `LanguageStatusItem.severity`   | `ManagedLanguageStatusItem.update`, likewise                                                                 |
| `window.createOutputChannel`, for the extension's log                                   | `context.logger` in a handler, `Log` in a service                                                            |
| `OutputChannel.show`, for that log                                                      | `LogChannel.show`                                                                                            |

See [UI](#ui), [Asking in several steps](#asking-in-several-steps) and
[Opening the log](#opening-the-log). The options of `QuickInput.one` and
`QuickInput.many` carry what `createQuickPick` is usually reached for: a callback
as the highlighted row changes, buttons, and a signal that closes the picker. A
button takes a `PickButtonLocation` to be somewhere else than in the title bar,
and `keepScrollPosition` leaves a long list where it is when one of its buttons
takes a row out. The `valueSelection` of `QuickInput.text` opens the box with a
part of its value selected, such as a file name without its extension.

### The editor

| With `vscode`                                                         | Here                                                                                                                             |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `window.activeTextEditor`                                             | `Editors.active`, or `module.commands.handleTextEditor`, whose handler is handed it                                              |
| `TextEditor.edit`                                                     | `ActiveEditor.edit`, or the shorter `ActiveEditor.replace`, `ActiveEditor.insertAtCursor` and `ActiveEditor.transformSelections` |
| several `TextEditor.edit` calls in one undo step                      | `ActiveEditor.editStages`                                                                                                        |
| `workspace.applyEdit`                                                 | `Editors.editFiles`                                                                                                              |
| `workspace.textDocuments`                                             | `Editors.documents`, or `Editors.document` for the one at a URI                                                                  |
| `workspace.openTextDocument`                                          | `Editors.openDocument`                                                                                                           |
| `window.showTextDocument`                                             | `Editors.show`                                                                                                                   |
| `TextEditor.document`                                                 | `ActiveEditor.document`, an `OpenDocument`                                                                                       |
| `TextDocument.version`, `TextDocument.isDirty`                        | `OpenDocument.version`, `OpenDocument.isDirty`                                                                                   |
| `window.onDidChangeActiveTextEditor`                                  | `Editors.onDidChangeActive`                                                                                                      |
| `window.onDidChangeTextEditorSelection`                               | `Editors.onDidChangeSelection`                                                                                                   |
| `workspace.onDidOpenTextDocument`, `workspace.onDidCloseTextDocument` | `Editors.onDidOpenDocument`, `Editors.onDidCloseDocument`                                                                        |
| `workspace.onDidChangeTextDocument`                                   | `Editors.onDidChangeDocument`                                                                                                    |
| `workspace.onDidSaveTextDocument`                                     | `Editors.onDidSaveDocument`                                                                                                      |
| any of those six, to react once the editor has gone quiet             | `module.editorWatchers.add`                                                                                                      |

See [Text editor commands](#text-editor-commands), [Documents](#documents) and
[Editor and document events](#editor-and-document-events).

### The workspace and settings

| With `vscode`                                               | Here                                                                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `workspace.getConfiguration`                                | `module.settings.add`, for a `defineSettings`, whose `token` injects a `SettingsAccessor`               |
| `workspace.onDidChangeConfiguration`                        | `SettingsAccessor.watch` for one key, `SettingsAccessor.onDidChange` for the group                      |
| `ConfigurationChangeEvent.affectsConfiguration`             | `SettingsChangeEvent.affects` for the group, `SettingsChangeEvent.affectsKey` for one key               |
| `workspace.workspaceFolders`                                | `Workspace.folders`                                                                                     |
| `workspace.getWorkspaceFolder`                              | `Workspace.folderOf`                                                                                    |
| `workspace.asRelativePath`                                  | `Workspace.relativePath`                                                                                |
| `workspace.onDidChangeWorkspaceFolders`                     | `Workspace.onDidChangeFolders`                                                                          |
| `workspace.isTrusted`, `workspace.onDidGrantWorkspaceTrust` | `Workspace.isTrusted`, `Workspace.onDidGrantTrust`                                                      |
| `workspace.isAgentManaged`                                  | `Workspace.isAgentManaged`                                                                              |
| `workspace.createFileSystemWatcher`                         | `module.fileWatchers.add` for a glob written in the code, `FileWatchers.watch` for one known at runtime |

See [Settings](#settings), [Workspace folders](#workspace-folders) and
[Hosted services and file watchers](#hosted-services-and-file-watchers).

### State and ownership

| With `vscode`                                                     | Here                                                                               |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `ExtensionContext.globalState`, `ExtensionContext.workspaceState` | `module.storage.add`, for a `defineStorage`                                        |
| `ExtensionContext.secrets`                                        | `module.secrets.add`, for a `defineSecret`; `Secrets` for keys the user names      |
| `ExtensionContext.subscriptions`                                  | `context.resources.own` in a handler, `module.raw.register` around a `vscode` call |

See [Storage and secrets](#storage-and-secrets). A `defineStorage` picks the
global or the workspace state with `scope`, and its `syncable` stands in for
`setKeysForSync`. Nothing a module declares is pushed onto `subscriptions`: the
application owns it. The last row is for what is left over — something a handler
creates, released when its operation settles, and what a `vscode` call returns,
which a raw registration keeps until the application stops.

### Views

| With `vscode`                                                                  | Here                                                                                                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `window.createTreeView`, `window.registerTreeDataProvider`                     | `module.treeViews.add`, over a `BaseTreeDataProvider`                                                                                                   |
| `TreeView.reveal`, `TreeView.selection`, `TreeView.visible`                    | `ManagedTreeView.reveal`, `ManagedTreeView.selection`, `ManagedTreeView.visible`, injected with the `token` of a `defineTreeView`                       |
| `TreeView.title`, `TreeView.description`, `TreeView.message`, `TreeView.badge` | `ManagedTreeView.patch`                                                                                                                                 |
| `window.registerWebviewViewProvider`                                           | `module.webviews.addView`                                                                                                                               |
| `WebviewView.visible`, `WebviewView.onDidChangeVisibility`, `WebviewView.show` | `ManagedWebviewView.visible`, `ManagedWebviewView.onDidChangeVisibility`, `ManagedWebviewView.show`, injected with the `token` of a `defineWebviewView` |
| `WebviewView.title`, `WebviewView.description`, `WebviewView.badge`            | `ManagedWebviewView.patch`                                                                                                                              |
| `window.createWebviewPanel`                                                    | `Webviews.openPanel`                                                                                                                                    |
| `WebviewPanel.title`, `WebviewPanel.iconPath`                                  | `ManagedWebviewPanel.patch`                                                                                                                             |
| `WebviewPanel.active`, `WebviewPanel.visible`, `WebviewPanel.viewColumn`       | `ManagedWebviewPanel.active`, `ManagedWebviewPanel.visible`, `ManagedWebviewPanel.column`                                                               |
| `WebviewPanel.onDidChangeViewState`                                            | `ManagedWebviewPanel.onDidChangeViewState`                                                                                                              |
| `Webview.postMessage`, `Webview.onDidReceiveMessage`                           | `ManagedWebviewPanel.rpc`, and that of a view's content, with `createWebviewRpcClient` in the page                                                      |
| `window.registerWebviewPanelSerializer`                                        | `module.webviews.restorePanel`                                                                                                                          |

See [Views: trees and webviews](#views-trees-and-webviews), and for a view or a
panel that is there already, [Using a tree view](#using-a-tree-view),
[Using a webview view](#using-a-webview-view) and [Using a panel](#using-a-panel).
What is in a webview talks to the extension as
[Messages between a page and the extension](#messages-between-a-page-and-the-extension)
shows, and [Checking what a page sends](#checking-what-a-page-sends) keeps the handlers
from what is wrong with it. [A long list in a tree](#a-long-list-in-a-tree) is shown a
page at a time, and [Writing a page in code](#writing-a-page-in-code) is for a webview
without a file.

### Language, lifecycle and the rest

| With `vscode`                                                        | Here                                                            |
| -------------------------------------------------------------------- | --------------------------------------------------------------- |
| `l10n.t`                                                             | `Localization.t`                                                |
| `env.language`                                                       | `Localization.language`                                         |
| `env.clipboard`                                                      | `Clipboard.readText`, `Clipboard.writeText`                     |
| setup that `activate` waits for, a loop that runs until `deactivate` | `module.hostedServices.add`, `module.hostedServices.background` |
| work that an event or a timer starts, outside any handler            | `Operations.run`                                                |
| the value `activate` returns                                         | `exports` on `defineExtension`                                  |
| anything else                                                        | `module.raw.register`                                           |

See [Clipboard](#clipboard),
[Hosted services and file watchers](#hosted-services-and-file-watchers),
[Publishing an API](#publishing-an-api) and
[The escape hatch](#the-escape-hatch).

`context.notify`, `context.ask`, `context.l10n`, `context.editors`,
`context.commands` and `context.status` are `Notifications`, `QuickInput`,
`Localization`, `Editors`, `Commands` and `StatusBar` again, already on a
handler's context. `context.ask` also takes a question back when the handler is
cancelled, as [UI](#ui) says. Code with no context — a provider, a listener, a class
of your own — reaches the same services through `inject`, as
[a class with no context](#a-class-with-no-context) shows.

What has no row has no model here: language providers, the editors that are
visible without the focus, the save that is about to happen, `workspace.fs`,
dialogs, terminals, tasks. `module.raw.register` is how to call those and still
have them owned.

## Ambient services

Declaring the same three or four services on forty handlers is what pushes
people into bundling them behind one meaningless token. A module can declare an
ambient set instead: every handler in it receives that set merged under its own
`inject`, so they stay explicit, typed and preflight-checked while being written
once.

<!-- sample: docs/samples/ambient-services.ts -->

```ts
import {
  Editors,
  Localization,
  Log,
  Notifications,
  QuickInput,
  defineCommandContract,
  defineModule,
  type Injected,
} from '@kkdev92/vscode-ext-kit';

// The services every handler in this module reaches for. Declared once, as a
// value, so it can be both injected and turned into a type.
const uses = {
  logger: Log,
  notify: Notifications,
  ask: QuickInput,
  editors: Editors,
  l10n: Localization,
} as const;

// The resolved shape of that set. Deriving it means a token added above cannot
// drift from the interface a feature is written against -- the alternative is a
// hand-written interface that goes stale the first time someone is in a hurry.
type Services = Injected<typeof uses>;

// Features take the bundle and stay out of the module file, which is what keeps
// a module readable once it has forty commands in it.
async function renameSymbol(services: Services): Promise<void> {
  const name = await services.ask.text({ prompt: services.l10n.t('New name') });
  if (name === undefined) {
    return;
  }
  const editor = services.editors.active;
  if (editor === undefined) {
    services.notify.error(services.l10n.t('Open a file first.'), { wait: false });
    return;
  }
  await editor.transformSelections(() => name);
  services.logger.info('renamed', { name });
}

export const Rename = defineCommandContract<readonly [], void>({ id: 'sample.rename' });

// Options second, so the module body does not gain a level of indentation.
// `defineModule(id, callback, options)` also works when you prefer it trailing.
export const editingModule = defineModule('editing', { uses }, (module) => {
  // No `inject` here: the ambient set is already merged in, and naming one of
  // its members again is a definition-time error rather than a shadowing rule.
  module.commands.handle(Rename, (_context, _args, services) => renameSymbol(services));
});
```

Services are excluded from the ambient set on purpose: a service's dependencies
_are_ the graph preflight validates, and an ambient entry there could hide one
or let a service depend on itself.

`notify`, `ask`, `l10n`, `editors`, `commands` and `status` are also on
`context` without being declared at all — `context.notify` resolves the same
token an `inject` would. Use the ambient set for everything else a module leans
on, and for features that take a bundle rather than a context.

### A class with no context

A handler is called with a `context`. A class the module builds is not: the
logic behind a view, a provider, a listener. That is where an extension usually
goes back to calling `vscode.window` itself, and where its tests go back to a
mock of `vscode`. The same map of tokens covers it — the class takes the
resolved bundle through its constructor, and whatever builds the class asks for
the map.

<!-- sample: docs/samples/ambient-class.ts -->

```ts
import {
  Localization,
  StatusBar,
  defineModule,
  serviceToken,
  type Injected,
} from '@kkdev92/vscode-ext-kit';

// The same shape as a module's ambient set: a value, so it can be both injected
// and turned into a type.
const uses = { status: StatusBar, l10n: Localization } as const;
type Services = Injected<typeof uses>;

// A class the module builds rather than a handler the framework calls: the
// logic behind a view, a provider, a listener. It has no `context`, and that is
// where an extension usually goes back to calling `vscode.window` itself. It
// takes the bundle through its constructor instead.
class SaveReporter {
  readonly #services: Services;

  constructor(services: Services) {
    this.#services = services;
  }

  saved(lineCount: number): void {
    const { status, l10n } = this.#services;
    status.flash(l10n.t('Saved {0} lines', String(lineCount)));
  }
}

const Reporter = serviceToken<SaveReporter>('sample.saveReporter');

export const reportingModule = defineModule('reporting', (module) => {
  // Built by the container, so every callback that asks for the token gets the
  // one instance. A service is the one declaration a module's ambient set does
  // not reach, so it names the map as its own `inject`.
  module.services.singleton(Reporter, {
    inject: uses,
    create: (services) => new SaveReporter(services),
  });

  // What listens for a save is a declaration, and its handler asks for the
  // class like anything else would.
  module.editorWatchers.add({
    id: 'sample.saveListener',
    events: ['save'],
    inject: { reporter: Reporter },
    handle: (_context, events, { reporter }) => {
      for (const { document } of events) {
        reporter.saved(document.lineCount);
      }
    },
  });
});
```

A class that only one callback needs can skip the token. The ambient set reaches
every callback a module declares except a service's factory — command handlers,
hosted services, watchers, views and raw registrations — so `bind`, `start` or
`resolveProvider` is handed the bundle and can build the class from it.

## Settings

<!-- sample: docs/samples/settings.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  defineSettings,
  setting,
  SettingsValidationPolicy,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';

// One declaration fixes the keys, their types, their defaults and the
// contribution scope VS Code needs in package.json.
const ProjectSettings = defineSettings({
  section: 'sample.projects',
  policy: SettingsValidationPolicy.Lenient,
  values: {
    enabled: setting.boolean({ default: true, scope: 'resource' }),
    limit: setting.number({ default: 10, minimum: 1, maximum: 500 }),
    mode: setting.enum({ values: ['fast', 'thorough'], default: 'fast' }),
    exclude: setting.stringArray({ default: ['**/node_modules/**'] }),
    // "Unset" is a value. The manifest has to say `["integer", "null"]` before
    // VS Code will accept a null default, and `validate` has to let null
    // through or every read of a cleared setting falls back to the default —
    // this moves both halves at once.
    maxWidth: setting.nullable(setting.integer({ default: 1200 }), { default: null }),
  },
});

// A section the extension reads but does not own. `contributed: false` says
// so: the manifest check will not ask package.json for it, and `describePlan`
// reports it as read rather than declared.
export const EditorSettings = defineSettings({
  section: 'editor',
  values: { tabSize: setting.integer({ default: 4, minimum: 1 }) },
  contributed: false,
});

export const DescribeSettings = defineCommandContract<readonly [], string>({
  id: 'sample.describeSettings',
});

export const settingsModule = defineModule('settings', (module) => {
  module.settings.add(ProjectSettings);

  module.commands.handle(DescribeSettings, {
    // The accessor is injectable under the definition's own token.
    inject: { settings: ProjectSettings.token },
    execute: (_context: OperationContext, _args, { settings }) => {
      // A read takes a scope, because VS Code resolves a different effective
      // value per resource and per language. `mode` is typed as the union.
      const values = settings.read().values;
      return `${values.mode}/${String(values.limit)}`;
    },
  });

  // What a hosted service opens goes into its own `resources`, released when
  // the application stops and when activation ends early. Releasing it in
  // `stop` instead would need a variable that `start` and `stop` share,
  // outside both -- and so shared by every application built from this module.
  module.hostedServices.add({
    id: 'settings.watcher',
    inject: { settings: ProjectSettings.token },
    start: (context, { settings }) => {
      // Fires only when *this* key's effective value actually changed — a
      // sibling key moving in the same section does not wake it.
      context.resources.own(
        settings.watch('enabled', undefined, (enabled) => {
          context.logger.info('projects toggled', { enabled });
        })
      );
      // `watch` follows what one scope reads. `enabled` can also be set for a
      // single folder, which moves nothing a read without a scope returns. A
      // change event says which keys it is about wherever they were written,
      // and the listener reads again for the resources it cares about.
      context.resources.own(
        settings.onDidChange((event) => {
          if (event.affectsKey('enabled') || event.affectsKey('exclude')) {
            context.logger.info('which projects are listed may have changed');
          }
        })
      );
    },
  });
});
```

Reading takes a scope, because VS Code resolves a different effective value per
resource and per language, and a language value outranks a _more local_
non-language value. An invalid configured value is never silently replaced:
`Strict` fails the read, `Lenient` falls back to the default **and** records a
diagnostic.

A change is heard two ways. `watch` follows one key as one scope reads it, and
calls back with the new value only when that value moved. `onDidChange` hands
over every change to the group, and the event says what it is about: `affects()`
for the group, `affectsKey('exclude')` for one key. Asked without a scope,
`affectsKey` answers for the key wherever it was written, so it is the one for
a `resource`-scoped or language-overridable setting whose listener reads again
for each document: a value set for one folder or one language counts, though a
read without a scope returns what it did before. Asked with a scope, it is yes
only where what the key reads moved. A change that names none of the group's
keys counts for every one of them, because that is how VS Code reports a group
written in a settings file as one object.

A setting that names a folder inside the workspace — where to save images,
where to export to — is a string, and the check that it stays inside is
`checkRelativePath`. It returns `'empty'`, `'absolute'` or `'parent'`, or
`undefined` when the value stays inside, and it judges the text the same way on
every platform, because Settings Sync carries one value to all of them: `\` is a
separator as well as `/`, and `C:images` is absolute even without a separator.
What to say about a problem, and which characters to refuse besides, stay the
extension's.

A log-level setting is a setting like any other, with one difference: VS Code
filters the extension's log channel by the level the user picks, and the API
gives an extension no way to change that level. A setting of the extension's
own can only make the log quieter, and `filterLogger` applies it.

<!-- sample: docs/samples/log-level.ts -->

```ts
import {
  Log,
  defineModule,
  defineSettings,
  filterLogger,
  serviceToken,
  setting,
} from '@kkdev92/vscode-ext-kit';

// VS Code filters the extension's log channel by the level the user picks with
// `Developer: Set Log Level`, and the API gives the extension no way to change
// it. A setting of the extension's own can therefore only make the log quieter
// -- `silent` included -- and `filterLogger` is how it does.
const LogSettings = defineSettings({
  section: 'sample',
  values: {
    logLevel: setting.enum({
      values: ['trace', 'debug', 'info', 'warn', 'error', 'silent'],
      default: 'info',
    }),
  },
});

interface Indexer {
  rebuild(): void;
}
const Indexer = serviceToken<Indexer>('sample.indexer');

export const indexingModule = defineModule('indexing', (module) => {
  module.settings.add(LogSettings);

  module.services.singleton(Indexer, {
    inject: { log: Log, settings: LogSettings.token },
    create: ({ log, settings }) => {
      // A function rather than a value: it is read on every entry, so a service
      // built once still follows the setting when the user changes it.
      const logger = filterLogger(log, () => settings.read().values.logLevel);
      return {
        rebuild: () => {
          logger.debug('rebuilding the index');
        },
      };
    },
  });
});
```

## Storage and secrets

<!-- sample: docs/samples/storage-and-secrets.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  defineSecret,
  defineStorage,
  s,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';

// Versioned, validated, migrated. A value written by an older build is upgraded
// on read and re-persisted; anything that fails validation falls back to
// `defaultValue` and is reported through `tryGet()` rather than thrown.
const RecentProjects = defineStorage({
  key: 'sample.recentProjects',
  scope: 'global',
  syncable: true,
  defaultValue: [] as readonly string[],
  schema: s.array(s.string()),
  version: 2,
  migrations: {
    // Version 0 is a plain value written before this kit was adopted.
    0: (old) => (typeof old === 'string' ? [old] : []),
    1: (old) => (Array.isArray(old) ? old.filter((entry) => typeof entry === 'string') : []),
  },
});

// A secret's value never appears in a log, a diagnostic or an error message --
// only its key does.
const ApiToken = defineSecret({ key: 'sample.apiToken' });

export const Remember = defineCommandContract<readonly [path: string], number>({
  id: 'sample.remember',
});

export const storageModule = defineModule('storage', (module) => {
  module.storage.add(RecentProjects);
  module.secrets.add(ApiToken);

  module.commands.handle(Remember, {
    inject: { recent: RecentProjects.token, token: ApiToken.token },
    execute: async (_context: OperationContext, [path], { recent, token }) => {
      // Runs once the writes before it are done, on the value they left. With a
      // `get` and a `set`, two commands at the same time would start from the
      // same list, and the second would drop what the first had added.
      const next = await recent.update((current) =>
        [path, ...current.filter((entry) => entry !== path)].slice(0, 10)
      );

      // `read()` resolves to undefined when unset, so an absent secret is not an
      // error to handle at every call site.
      const secret = await token.read();
      return secret === undefined ? next.length : next.length + 1;
    },
  });
});
```

Storage writes for one key are serialised, and a legacy key is deleted only after
the new one is committed, so an interrupted migration cannot destroy the only copy
of a value. Values are validated before they are stored as well as after they are
read — the read side falls back, so an unchecked write would fail nowhere at all.

`update` takes its turn among those writes, and its function returns the value to
store, or `undefined` to leave what is there. Use `set` for a value that does not
depend on the one it replaces.

In global scope, VS Code hands a change back to the window that made it a moment
later, and what it hands back replaces all of the extension's global state. A value
stored in between reads as the older one until it is handed back as well, and is
lost if anything else is stored before that. An `update` in that moment starts from
the older value too. Keep what changes several times a second in memory, and store
it once it has settled. Workspace scope has no such gap.

Secrets are strict about disclosure: a schema failure reports the key, the vendor
and an issue count — never a message, a path or a value.

## Hosted services and file watchers

<!-- sample: docs/samples/hosted-service-and-watcher.ts -->

```ts
import { defineModule, serviceToken, type OperationContext } from '@kkdev92/vscode-ext-kit';

interface Cache {
  warm(): Promise<void>;
  invalidate(paths: readonly string[]): void;
}
const Cache = serviceToken<Cache>('sample.cache');

export const backgroundModule = defineModule('background', (module) => {
  module.services.singleton(Cache, () => ({
    warm: () => Promise.resolve(),
    invalidate: () => undefined,
  }));

  // Async initialisation belongs in a hosted service, never in a service
  // factory: factories are synchronous so that resolution cannot deadlock.
  // Activation awaits `start`, and a throw here rolls the activation back.
  module.hostedServices.add({
    id: 'cache.warmup',
    inject: { cache: Cache },
    start: async (_context, { cache }) => {
      await cache.warm();
    },
  });

  // A background loop is started but not awaited. The host tracks it, so it is
  // never fire-and-forget, and `context.delay` resolves early on shutdown so a
  // sleeping loop cannot hold the budget hostage.
  module.hostedServices.background({
    id: 'cache.refresh',
    inject: { cache: Cache },
    run: async (context, { cache }) => {
      while (!context.signal.aborted) {
        await context.delay(30_000);
        if (context.signal.aborted) return;
        await cache.warm();
      }
    },
  });

  // Watcher batches arrive debounced and deduped, and each batch runs as an
  // operation: its own id, logger, cancellation signal and resource scope.
  module.fileWatchers.add({
    id: 'projects.files',
    patterns: ['**/*.project.json'],
    ignorePatterns: ['**/node_modules/**'],
    debounceDelay: 200,
    // Without a bound, a burst that never pauses is never delivered; with it,
    // the pending batch goes out at least this often.
    maxWait: 2_000,
    inject: { cache: Cache },
    handle: (context: OperationContext, events, { cache }) => {
      context.logger.debug('files changed', { count: events.length });
      cache.invalidate(events.map((event) => event.uri.fsPath));
    },
  });
});
```

`module.fileWatchers.add` is for a glob known when the code is written. For one
the user just types, inject `FileWatchers` and call `watch` — same ability, one
entry for each of the two moments you can know the pattern.

`patterns` goes to VS Code as it is, and `ignorePatterns` filters what comes back.
It reads the same syntax (`*`, `?`, `**`, `{a,b}`, `[a-c]`, `[!a-c]`) and compares
it with the end of the path, so `*.log` leaves out every log file. An entry with
no `*` and no `?` is text: `dist` leaves out every path with those letters in it,
`src/distance.ts` too, while `dist/**` leaves out only folders of that name.

A hosted service is for work that runs: an initialisation activation waits for,
or a loop. A provider or an event subscription on the raw API has nothing to
run. It only has to exist until deactivation, and `module.raw.register` owns it
in the module's scope through `registrations.own` — see
[the escape hatch](#the-escape-hatch).

When a hosted service does open something, hand it to `context.resources`, as the
settings watcher above does. It is kept until the application stops, also when a
background loop returns before that. Then it is released in reverse order: after
the service's `stop` and before an earlier service stops. What a background loop
opened goes last, once every service has stopped and the loop has ended. A `start`
that throws gets no `stop`, and what it had opened is released as well.

`context.signal` is for cancelling the work itself. A listener on it is not the
place to release something: added after an `await`, it is never called when the
signal aborted during the wait, and what it was meant to release stays open.

## Workspace folders

`Workspace` reads the open folders when asked, says which one a resource is in,
and writes a resource's path the way the Explorer shows it: relative to its
folder, starting with the folder's name when more than one is open. Which folder
a resource belongs to is VS Code's answer rather than a comparison of paths —
with folders nested the innermost wins, and letter case is compared the way the
resource's file system compares it — so a multi-root or remote workspace is not
a special case.

<!-- sample: docs/samples/workspace-folders.ts -->

```ts
import {
  Workspace,
  defineCommandContract,
  defineModule,
  plainText,
  s,
} from '@kkdev92/vscode-ext-kit';

// From the Explorer's menu it gets the file that was clicked, from the palette
// nothing. Then it is about the file the user is in.
export const Reveal = defineCommandContract(
  { id: 'sample.reveal' },
  { args: s.tuple([s.fallback(s.uri(), undefined)]) }
);

export const foldersModule = defineModule('folders', (module) => {
  module.commands.handle(Reveal, {
    inject: { workspace: Workspace },
    execute: (context, [clicked], { workspace }) => {
      const target = clicked ?? context.editors.active?.document.uri;
      if (target === undefined) {
        context.notify.warn(context.l10n.t('Open a file first.'), { wait: false });
        return;
      }
      // In no folder: say so, rather than show a path the user cannot place.
      if (workspace.folderOf(target) === undefined) {
        // A path can hold what VS Code draws as a link in a message.
        context.notify.warn(
          plainText(context.l10n.t('{0} is outside the workspace.', target.fsPath)),
          { wait: false }
        );
        return;
      }
      // The text the Explorer shows: relative to the folder, and starting with
      // the folder's name when more than one is open.
      context.notify.info(
        plainText(context.l10n.t('Revealed {0}', workspace.relativePath(target))),
        { wait: false }
      );
    },
  });

  // Folders come and go while the extension runs. The hosted service owns the
  // subscription, and gives it up when it stops.
  module.hostedServices.add({
    id: 'sample.folders',
    inject: { workspace: Workspace },
    start: (context, { workspace }) => {
      context.resources.own(
        workspace.onDidChangeFolders(() => {
          context.logger.info('folders changed', { count: workspace.folders().length });
        })
      );
    },
  });
});
```

A test arranges folders with `host.workspace._setFolders([...])`, which also
fires `onDidChangeFolders`. The test host starts with one folder, `/workspace`.

### Workspace trust

The same service says whether the workspace is trusted, and when it becomes so.
A module's `requires: { trust: true }` is for a module that cannot run at all
without trust: preflight reads it once and refuses activation. An extension that
supports Restricted Mode needs the other half — it is running either way, holds
back what the workspace's files could have chosen, and does it once the user
trusts the folder.

<!-- sample: docs/samples/workspace-trust.ts -->

```ts
import { Workspace, defineModule, type Logger } from '@kkdev92/vscode-ext-kit';

// Stands in for work the workspace's own files decide: a tool path taken from
// a workspace setting, a script to run, a presets file to read.
function loadPresets(logger: Logger): void {
  logger.info('presets loaded');
}

export const presetsModule = defineModule('presets', (module) => {
  module.hostedServices.add({
    id: 'presets.loader',
    inject: { workspace: Workspace },
    start: (context, { workspace }) => {
      // An extension that supports Restricted Mode runs whether or not the
      // workspace is trusted, so trust is asked about before the work, not
      // assumed from having been activated.
      if (workspace.isTrusted()) {
        loadPresets(context.logger);
      }
      // Trust can be granted while the extension is running. This is where it
      // does what it held back.
      context.resources.own(
        workspace.onDidGrantTrust(() => {
          loadPresets(context.logger);
        })
      );
    },
  });
});
```

`isTrusted()` is read when called, so a command asks it at the moment it is
about to act. VS Code has an event for trust being granted and none for it being
withdrawn, and the service is the same. In a test, start the host restricted
with `createTestHost({ plan, environment: { isTrusted: false } })` and call
`host.workspace._grantTrust()`; a unit test of a feature that takes the service
passes `createFakeWorkspace(['/repo'], { trusted: false })`.

### The Agents window

VS Code has a window of its own for agent sessions, which `code --agents` opens.
The extension starts there if the user enables it or its manifest declares
support. Merge the following property into the root of `package.json`.

```json
{
  "capabilities": {
    "agentsWindow": { "supported": true }
  }
}
```

Try the extension there before declaring it, because two things differ. The
window has no status bar, no views of extensions and no debugger. Declaring a
status bar item or a view is no error there: it is created, and the user never
sees it. Commands, notifications, pickers, editors and webview panels are all
there, so what a status bar item says can be said by one of those.
`Workspace.isAgentManaged()` tells which window it is.

<!-- sample: docs/samples/agents-window.ts -->

```ts
import {
  Workspace,
  defineCommandContract,
  defineModule,
  defineStatusBarItem,
} from '@kkdev92/vscode-ext-kit';

const LastBuild = defineStatusBarItem({ id: 'sample.lastBuild', text: '$(tools) Not built' });

export const Build = defineCommandContract({ id: 'sample.build', title: 'Build' });

export const buildModule = defineModule('build', (module) => {
  module.statusBar.add(LastBuild);

  module.commands.handle(Build, {
    inject: { workspace: Workspace, lastBuild: LastBuild.token },
    execute: (context, _args, { workspace, lastBuild }) => {
      const result = context.l10n.t('Built in {0} seconds', 4);
      lastBuild.update(`$(tools) ${result}`);
      // The Agents window has no status bar to read it from.
      if (workspace.isAgentManaged()) {
        context.notify.info(result, { wait: false });
      }
    },
  });
});
```

The other thing is what a folder means. The folders are those of the session the
user is looking at. They change when the user turns to another one, which fires
`onDidChangeFolders`, and a session can span projects, so a file outside them
can still be part of the work. Every session is in the same workspace, whatever
its folders are, so they share what is stored with `scope: 'workspace'`. A value
that belongs to one project has to name the project it belongs to.

VS Code says which window it is from 1.150 on, so in an older one the answer is
`false` everywhere. In a test, `host.workspace._setAgentManaged(true)` arranges
it, and a unit test passes `createFakeWorkspace(['/repo'], { agentManaged: true })`.

## Clipboard

`Clipboard` reads and writes the system clipboard as text.

<!-- sample: docs/samples/clipboard.ts -->

```ts
import { Clipboard, defineCommandContract, defineModule, s } from '@kkdev92/vscode-ext-kit';

export const CopyPath = defineCommandContract(
  { id: 'sample.copyPath' },
  { args: s.tuple([s.fallback(s.uri(), undefined)]) }
);
export const UpperCaseClipboard = defineCommandContract<readonly [], void>({
  id: 'sample.upperCaseClipboard',
});

export const clipboardModule = defineModule('clipboard', (module) => {
  module.commands.handle(CopyPath, {
    inject: { clipboard: Clipboard },
    execute: async (context, [clicked], { clipboard }) => {
      const target = clicked ?? context.editors.active?.document.uri;
      if (target === undefined) {
        context.notify.warn(context.l10n.t('Open a file first.'), { wait: false });
        return;
      }
      await clipboard.writeText(target.fsPath);
      context.status.flash('$(clippy) Copied');
    },
  });

  module.commands.handle(UpperCaseClipboard, {
    inject: { clipboard: Clipboard },
    execute: async (context, _args, { clipboard }) => {
      const text = await clipboard.readText();
      // Empty is also what VS Code answers in a browser when the page may not
      // read the clipboard, so the message does not claim to know which.
      if (text.length === 0) {
        context.notify.warn(context.l10n.t('There is no text on the clipboard.'), { wait: false });
        return;
      }
      await clipboard.writeText(text.toUpperCase());
    },
  });
});
```

A read or a write that VS Code rejects is rejected here too, and the command
with it unless the handler catches it. In a test, `host.clipboard.writes` lists
what the application wrote, `host.clipboard._set(text)` puts text there the way
another application would, and `host.clipboard._failNext(error)` fails the next
read or write.

## Command arguments

TypeScript checks the arguments when your own code invokes a contract. A
keybinding, a menu and another extension pass whatever they have, and it reaches
the handler as it is. A contract with `args` has it checked first.

<!-- sample: docs/samples/command-arguments.ts -->

```ts
import { defineCommandContract, defineModule, s } from '@kkdev92/vscode-ext-kit';

// The palette passes nothing. A keybinding passes what the user wrote as its
// `args` in keybindings.json, which can be anything. The contract takes its
// argument types from the schema, so there is nothing to write twice.
export const InsertText = defineCommandContract(
  { id: 'sample.insertText' },
  { args: s.tuple([s.optional(s.object({ text: s.string({ minLength: 1 }) }))]) }
);

export const insertModule = defineModule('insert', (module) => {
  module.commands.handle(InsertText, async (context, [options]) => {
    // Checked before this runs: `options` is absent, or has a text in it.
    const text =
      options?.text ?? (await context.ask.text({ prompt: context.l10n.t('Text to insert') }));
    if (text !== undefined) {
      await context.editors.active?.insertAtCursor(text);
    }
  });
});
```

`s.tuple` takes one schema per argument. An argument at the end whose schema
accepts `undefined` may be left out, by a typed caller as well. What follows the
last one is dropped, because a menu can pass more than a command declares: the
Explorer's passes the resource that was clicked and then everything that is
selected.

`s.uri()` is such a resource. The menus of the Explorer, of an editor and of its
title pass one as the first argument, and the palette and most keys pass nothing.
Two of those menus can also pass an object that is not a resource: the Explorer's
on its empty part, when several folders are open, and an editor title's when the
editor shows no file. `s.fallback(s.uri(), undefined)` turns all of that into
`undefined`, and the handler goes on with the active editor, the way
[Workspace folders](#workspace-folders) and [Clipboard](#clipboard) do. For the
whole selection of the Explorer, declare the second argument too:
`s.fallback(s.array(s.uri()), [])`.

A command that was picked in a context menu of the Explorer or of an editor and
fails shows nothing in the window. The palette shows the message in a dialog, and a
keybinding in a notification; for these menus VS Code writes it to the log of the
extension host. A command that is in one of them takes what it can use, and says
itself what went wrong.

When the check fails the handler does not run, and the caller gets a
`ValidationError`. Its message is all that a keybinding shows, so it says which
argument and why: `Invalid arguments for "sample.insertText" (args[0].text: must
be a string).` Any library that implements
[Standard Schema](https://standardschema.dev/) can take the place of `s` there,
as long as it validates synchronously. `validateSchema(schema, value)` makes the
same check for anything else that comes from outside, such as a file that was
read, and returns the `value` or the `issues`. The messages of a webview have
[a check of their own](#checking-what-a-page-sends).

A command that cannot do without an argument, such as one for a row of a view, can
only fail in the palette. Merge this menu entry into `contributes` in
`package.json` to hide it there. The [manifest check](#keeping-packagejson-honest)
reports a missing entry.

```json
{
  "menus": {
    "commandPalette": [{ "command": "sample.openItem", "when": "false" }]
  }
}
```

## A command that is already running

A key that is pressed twice calls its command twice, and the second call comes while
the first is still at work. The two run side by side, unless `whileRunning` says
otherwise.

<!-- sample: docs/samples/command-overlap.ts -->

```ts
import { defineCommandContract, defineModule, s } from '@kkdev92/vscode-ext-kit';

import { ProjectIndex } from './commands-and-services.js';

export const Refresh = defineCommandContract<readonly [], number>({ id: 'sample.refresh' });
export const ShowPage = defineCommandContract(
  { id: 'sample.showPage' },
  { args: s.tuple([s.string({ minLength: 1 })]) }
);

export const overlapModule = defineModule('overlap', (module) => {
  // One refresh is enough for both calls. The second starts nothing, and has
  // the number that the first one comes to.
  module.commands.handle(Refresh, {
    inject: { index: ProjectIndex },
    whileRunning: 'join',
    execute: (context, _args, { index }) => index.rebuild(context.signal),
  });

  // The user wants to see the page that was asked for last. Side by side, a slow
  // answer for the first could come after it and take its place.
  module.commands.handle(ShowPage, {
    whileRunning: 'restart',
    execute: async (context, [name]) => {
      const address = `https://docs.example.com/${encodeURIComponent(name)}`;
      const response = await fetch(address, { signal: context.signal });
      const content = await response.text();
      await context.editors.show({ content, languageId: 'html' }, { preview: true });
    },
  });
});
```

| `whileRunning` | A call that comes while the command runs                                                           |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `'join'`       | Starts nothing, and has the result of the run there is                                             |
| `'restart'`    | Cancels the run there is and starts when that has ended. Both calls have the result of the new run |
| `'queue'`      | Starts when the calls before it have ended                                                         |

Only a command without arguments can have `'join'`: with other arguments the second call
asks for other work, which nobody would do. `'restart'` cancels through
`context.signal`, so a handler that does not pass it on goes on to its end first. A
handler that waits for a call of its own command waits for itself.

No call ends with an error because there was another one. VS Code cannot tell a command
that was cancelled from one that failed. It shows the error of both, the palette in a
dialog and a keybinding in a notification. A handler whose user cancels something returns
for the same reason, and does not throw.

## Text editor commands

<!-- sample: docs/samples/text-editor-commands.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  type ActiveEditor,
  type OperationContext,
} from '@kkdev92/vscode-ext-kit';

export const UpperCase = defineCommandContract<readonly [], void>({ id: 'sample.upperCase' });
export const Normalize = defineCommandContract<readonly [], void>({ id: 'sample.normalize' });

export const editorModule = defineModule('editor', (module) => {
  // `handleTextEditor` hands the handler an `ActiveEditor` -- the same object
  // `Editors.active` returns -- so VS Code has already answered "is there an
  // editor?" before the body runs.
  module.commands.handleTextEditor(UpperCase, async (_context, editor) => {
    await editor.transformSelections((text) => text.toUpperCase());
  });

  module.commands.handleTextEditor(
    Normalize,
    async (context: OperationContext, editor: ActiveEditor) => {
      // Several edits, one undo step. The stages run in order, each seeing the
      // document the previous one left behind, and the whole run collapses into
      // a single Ctrl+Z -- which is why this is not a loop over `edit`.
      const applied = await editor.editStages([
        (current) =>
          current.selections.map((range) => ({ range, text: current.text(range).trimEnd() })),
        (current) =>
          current.selections.map((range) => ({
            range,
            text: current.text(range).split('\r\n').join('\n'),
          })),
      ]);
      context.logger.info('normalized', { applied });
    }
  );
});
```

A text editor command is **fire-and-forget**, measured rather than assumed: VS
Code runs the handler inside `activeTextEditor.edit(...)` and discards its
result, logging a rejection rather than propagating it. So `commands.execute`
resolves `undefined` while the handler is still working. When a caller needs the
result or the failure, use `module.commands.handle` with `Editors.active`
instead.

It also does **not** grey the Command Palette entry out when no editor is open —
that is `enablement` / `commandPalette` `when` in `package.json`.

## Documents

`Editors` also reads the documents VS Code has loaded, loads one, and shows one
in an editor.

<!-- sample: docs/samples/documents.ts -->

```ts
import { defineCommandContract, defineModule, s, type WatchedUri } from '@kkdev92/vscode-ext-kit';

// For the code of the extension to call, with both. Anyone can run a command,
// though, so the schema turns away a call that comes without them.
export const RevealWord = defineCommandContract<readonly [WatchedUri, string], boolean>(
  { id: 'sample.revealWord' },
  { args: s.tuple([s.uri(), s.string({ minLength: 1 })]) }
);
export const UnsavedReport = defineCommandContract<readonly [], void>({
  id: 'sample.unsavedReport',
});

export const documentsModule = defineModule('documents', (module) => {
  // Jump to a word in a file. `openDocument` loads the file without showing
  // it, and resolves to the document already open when there is one, so the
  // search sees what the user has typed and not yet saved.
  module.commands.handle(RevealWord, async (context, [uri, word]) => {
    const document = await context.editors.openDocument(uri);
    const offset = document.text().indexOf(word);
    if (offset === -1) {
      return false;
    }
    await context.editors.show(document, {
      selection: document.rangeOfOffsets(offset, offset + word.length),
    });
    return true;
  });

  // A report in a tab of its own, beside what the user is working on.
  module.commands.handle(UnsavedReport, async (context) => {
    const unsaved = context.editors
      .documents()
      // Loaded is wider than "a file with a tab": a channel showing in the
      // Output panel is a document too, so say which ones are meant.
      .filter((document) => document.uri.scheme === 'file' && document.isDirty)
      .map((document) => `- ${document.uri.fsPath} (${String(document.lineCount)} lines)`);

    await context.editors.show(
      { content: ['# Unsaved files', '', ...unsaved].join('\n'), languageId: 'markdown' },
      { column: 'beside', preview: false }
    );
  });
});
```

An `OpenDocument` is a live view, not a snapshot: every read answers for the
document as it is now. One object stands for a document for as long as it stays
open, so `editor.document === editors.document(uri)` holds and a `Map` can be
keyed on one. An editor is a new object on every read of `Editors.active`, so
"is this still the document I started on?" is asked of `editor.document`. To
tell whether the text moved on across an `await`, compare `document.version`
with the value read before it.

`Editors.show` takes an open document, a URI, or `{ content, languageId }` for
a new untitled one, and resolves to the editor it showed. It and
`Editors.openDocument` reject when the resource cannot be read as text.
`isClosed` turns true once VS Code lets go of a document, which is not when its
tab closes: VS Code decides when, and can keep a document long after.

In a test, `host.editors._open({ uri, text, show: false })` puts a document
where `openDocument` will find it; `_edit`, `_save` and `_setLanguage` change
one the way a user would; `_focus` and `_close` move the focus and close one;
and `host.editors.shown` lists what was shown, with the options asked for.

## Editor and document events

What happens to editors and documents reaches an extension in two ways, and
which one fits depends on when the reaction has to come.

<!-- sample: docs/samples/editor-events.ts -->

```ts
import {
  Editors,
  defineModule,
  serviceToken,
  type OpenDocument,
  type TextContentChange,
} from '@kkdev92/vscode-ext-kit';

interface Outline {
  /** Reads the headings of a document again. */
  rebuild(document: OpenDocument): void;
  /** Moves the headings it has along with an edit, until the next rebuild. */
  shift(document: OpenDocument, changes: readonly TextContentChange[]): void;
  forget(document: OpenDocument): void;
}
const Outline = serviceToken<Outline>('sample.outline');

export const outlineModule = defineModule('outline', (module) => {
  module.services.singleton(Outline, () => ({
    rebuild: () => undefined,
    shift: () => undefined,
    forget: () => undefined,
  }));

  // Reacting once the editor has gone quiet is a declaration. What happened in
  // the quiet window arrives as one batch, each kind once for a document, and
  // the batch runs as an operation: its own id, logger, cancellation signal
  // and resource scope.
  module.editorWatchers.add({
    id: 'outline.refresh',
    events: ['open', 'change', 'close'],
    languages: ['markdown'],
    debounceDelay: 300,
    // Without a bound, typing that never pauses is never delivered; with it,
    // the pending batch goes out at least this often.
    maxWait: 2_000,
    inject: { outline: Outline },
    handle: (context, events, { outline }) => {
      for (const event of events) {
        // Every kind listed is about a document, so every entry has one. It is
        // live: it reads the text as it is now, not as it was at the event.
        if (event.type === 'close') {
          outline.forget(event.document);
        } else {
          outline.rebuild(event.document);
        }
      }
      context.logger.debug('outline refreshed', { count: events.length });
    },
  });

  // Seeing every event as it happens is a subscription on `Editors`. A batch
  // says that a document changed; a listener is told what changed, edit by
  // edit, which is what keeps the line of each heading right in between.
  module.hostedServices.add({
    id: 'outline.shift',
    inject: { editors: Editors, outline: Outline },
    start: (context, { editors, outline }) => {
      context.resources.own(
        editors.onDidChangeDocument(({ document, changes }) => {
          // A document that only became unsaved, or saved, reports no spans.
          if (changes.length > 0 && document.languageId === 'markdown') {
            outline.shift(document, changes);
          }
        })
      );
    },
  });
});
```

`module.editorWatchers.add` is for reacting once things have settled: a preview
that follows the text, an index that follows saves, a status item that follows
the focus. `events` lists the kinds to collect — `'active'`, `'selection'`,
`'open'`, `'change'`, `'save'` and `'close'` — and the handler's batch is typed
by that list, so a watcher whose kinds are all about documents reads
`event.document` without asking for `event.type` first. A batch holds each kind
once for a document, in the order things last happened, and a change of the
active editor once, with where the focus ended up. Its entries are live views,
so a handler reads what is true when it runs rather than replaying what
happened.

Three things are kept out of a batch. `languages` drops documents and
selections in any other language, by the language a document had when the event
happened; `'active'` is not filtered, because a handler has to hear that the
focus left its language as well as that it arrived. A document that only became
unsaved, or saved again, is not a `'change'`. And a channel showing in the
Output panel, which VS Code reports as a document that changes with every line
written to it, is left out except as the active editor: a handler that logs
would otherwise be woken by its own lines.

The `onDid*` members of `Editors` are for the rest: a listener that has to see
every event as it happens, or one that lives only as long as something the
extension opened. They report what VS Code reports, when it reports it, with
what a batch leaves behind — the spans of a change and whether undo or redo
caused it, what moved a selection. Nothing is filtered there, so a listener
that writes to the log has to leave documents whose `uri.scheme` is `'output'`
alone. The caller owns the subscription: `context.resources.own` ties one to an
operation, and one still open when the application stops is released with it.

VS Code's own order shows through both, and it is not always the obvious one:

- Moving from one editor to another can arrive as two changes of the active
  editor, the first with none, so `undefined` does not mean the last editor
  closed.
- Changing a document's language is reported as the document closing and then
  opening. It is the same `OpenDocument` both times, and its `isClosed` stays
  false.
- A document closes when VS Code lets go of it, which is not when its tab
  closes.
- Edits applied together are one change, with its spans last in the document
  first.

In a test, driving the fake editor fires the same events in the same order:
`_open`, `_edit`, `_select`, `_save`, `_setLanguage`, `_focus` and `_close` on
`host.editors` each report what the same act reports in a window. A declared
watcher waits for its quiet window there too, so a test of one uses fake timers
and advances them past `debounceDelay`.

## UI

<!-- sample: docs/samples/ui.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  defineStatusBarItem,
  Notifications,
  QuickInput,
  type OperationContext,
  type PickItem,
} from '@kkdev92/vscode-ext-kit';

// Declared UI is created eagerly at activation and owned by the host: visible
// immediately, disposed on stop, no `context.subscriptions` bookkeeping.
const SyncStatus = defineStatusBarItem({
  id: 'sample.syncStatus',
  text: '$(cloud) Idle',
  command: 'sample.sync',
  tooltip: 'Sync projects',
});

export const Sync = defineCommandContract<readonly [], boolean>({ id: 'sample.sync' });

export const uiModule = defineModule('ui', (module) => {
  module.statusBar.add(SyncStatus);

  module.commands.handle(Sync, {
    // Every UI surface arrives through a token, so all three are fakes in a
    // test with no VS Code anywhere.
    inject: { status: SyncStatus.token, notify: Notifications, ask: QuickInput },
    execute: async (context: OperationContext, _args, { status, notify, ask }) => {
      const items: readonly PickItem<'all' | 'changed'>[] = [
        { value: 'all', label: 'Everything' },
        { value: 'changed', label: 'Changed only' },
      ];
      // The signal is the operation's, so the picker closes when the command is
      // cancelled or the extension stops -- not only on Escape.
      const target = await ask.one(items, { title: 'Sync what?', signal: context.signal });
      if (target === undefined) {
        return false;
      }

      status.update('$(sync~spin) Syncing', 'Sync in progress');
      // Progress belongs to the operation: one session, cancellable, and tied to
      // the same signal the handler already has.
      await context.progress.run({ title: 'Syncing projects' }, async (reporter) => {
        reporter.report({ message: target.value, increment: 50 });
        await Promise.resolve();
      });
      status.update('$(cloud) Idle');

      // It reports, and nothing waits for it. Awaited, it would keep the command
      // running until the user closes the notification.
      notify.info('Sync finished', { wait: false });
      return true;
    },
  });
});
```

Declared UI (status bar, language status, tree views) is created eagerly at
activation, so it is visible without anything having to inject it first, and the
view is disposed before the provider it renders.

The `signal` of that picker is there because `ask` was injected, and an injected
service belongs to no operation. Without it the picker stays on the screen when the
command is cancelled, and the command goes on waiting. `context.ask` has the signal by
itself: what it opened closes when the operation is cancelled, and the answer is
`undefined`, as after Escape.

`set` changes the parts of a status bar item it is given and leaves the others as
they are. A part that no longer applies is taken away with `null`:
`status.set({ text: '$(check) Passed', backgroundColor: null })` ends what
`backgroundColor: 'error'` began. The `update` of a language status item reads its
second argument the same way. When an extension has more than one status bar item,
give each a `name`; it is what tells them apart in the menu where users hide them.

The rows of a picker are plain objects with a `value`. `toPickItem(value, { … })`
builds one with an icon by name, and `toPickButton('trash', { tooltip: 'Remove' })`
a button. In the `buttons` of a row it is answered by `onTriggerItemButton`, and in
those of the picker by `onTriggerButton`. `toPickSeparator('Recent')` between two rows
starts a group with that heading. Nobody can choose it, so the answer has the
`value` of a row all the same.

Progress is a notification unless its `location` says otherwise: `'window'` is
the status bar and `'source-control'` the Source Control view. A list that is
being loaded shows it best by itself, with `location: { viewId: TaskList.id }` for
a view declared as `TaskList`. That draws a bar at the top of the view, which has
room for neither the title nor a cancel button.

A notification has that button with `cancellable: true`, and pressing it aborts the
`signal` that the task is handed. Most work ends with an error then, and so does the
command that awaits it, which [VS Code shows like any other](#a-command-that-is-already-running).
`context.progress.steps` gives back `cancelled` instead. Around `context.progress.run`,
catch the error and return where `isCancellation(error)` is true.

VS Code answers a notification when it is closed. One that has left the corner of
the window is still open in the notification center, so a command that awaits it
is still running, and so is everything that waits for that command. Await one
when the answer matters: it has buttons, or what comes next should not start
before it has been read. A message that only reports something is shown with
`{ wait: false }`. That call returns nothing, and a failure to show the message
goes to the log. It takes no buttons, because nobody would hear which one was
pressed.

VS Code draws `[label](target)` in some texts as a link, and a click on one to
`command:` runs that command. It does so in a notification, a progress
notification, the prompt of a pick or an input, the validation message of an
input and the detail of a language status item. A text that holds a file name, a
setting of the workspace or an error from another program can turn into a link
that way. Pass it through `plainText`, as [Workspace folders](#workspace-folders)
does, and it stays text.

A `when` clause in `package.json` decides whether a menu entry, a keybinding or
a view shows. It can read a setting directly, as `config.` followed by the
setting's id, so a context key that only mirrors a setting is not needed. For
anything else an extension sets a key of its own with the built-in `setContext`
command, and `Commands` runs it like any other command:

<!-- sample: docs/samples/context-keys.ts -->

```ts
import { Commands, defineExtension, defineModule, serviceToken } from '@kkdev92/vscode-ext-kit';
import { createTestHost } from '@kkdev92/vscode-ext-kit/testing';

interface Projects {
  count(): number;
  onDidChange(listener: () => void): { dispose(): void };
}
const Projects = serviceToken<Projects>('sample.projects');

// A `when` clause in package.json -- on a menu entry, a keybinding, a view --
// reads context keys, and an extension sets its own with the built-in
// `setContext` command. `Commands` runs it: as `context.commands` in a handler,
// or injected, as here, into a hosted service that keeps a key in step with the
// application's state.
export const contextModule = defineModule('context', (module) => {
  module.services.singleton(Projects, () => ({
    count: () => 0,
    onDidChange: () => ({ dispose: () => undefined }),
  }));

  module.hostedServices.add({
    id: 'sample.hasProjects',
    inject: { commands: Commands, projects: Projects },
    start: async (context, { commands, projects }) => {
      const publish = (): Promise<void> =>
        commands.execute('setContext', 'sample.hasProjects', projects.count() > 0);
      // Awaited, so the key is in place before activation reports done.
      await publish();
      context.resources.own(
        projects.onDidChange(() => {
          publish().catch((error: unknown) => {
            context.logger.warn('could not set sample.hasProjects', { error: String(error) });
          });
        })
      );
    },
  });
});

export const app = defineExtension({ name: 'Sample', modules: [contextModule] });

// The fake command capability knows only the commands registered on it, and
// `setContext` is the platform's. A test registers a stand-in for it before
// start, and reads back what the application set.
export async function readsTheKey(): Promise<unknown> {
  const host = createTestHost({ plan: app.plan });
  const keys = new Map<string, unknown>();
  host.commands.register('setContext', (key, value) => {
    keys.set(String(key), value);
  });
  await host.start();
  await host.stop();
  return keys.get('sample.hasProjects');
}
```

### Asking in several steps

`context.ask.wizard()` asks one question after another. It shows which step the
user is on, and from the second one a button that goes back:

<!-- sample: docs/samples/wizard.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  inputStep,
  quickpickStep,
  toPickItem,
} from '@kkdev92/vscode-ext-kit';

type Kind = 'feature' | 'fix';

export const NewBranch = defineCommandContract({ id: 'sample.newBranch', title: 'New Branch' });

export const branchModule = defineModule('branch', (module) => {
  module.commands.handle(NewBranch, async (context) => {
    const answers = await context.ask
      .wizard()
      .step(
        'kind',
        quickpickStep({
          placeholder: 'What is the branch for?',
          items: () => [
            toPickItem<Kind>('feature', { label: 'Feature' }),
            toPickItem<Kind>('fix', { label: 'Fix' }),
          ],
        })
      )
      // Asked about a fix only, so in the type of the answers it can be missing.
      .optionalStep('issue', inputStep({ prompt: 'Number of the issue' }), {
        skip: ({ kind }) => kind !== 'fix',
      })
      .step(
        'name',
        inputStep({
          prompt: 'Name of the branch',
          // A step knows the answers before it.
          value: ({ kind, issue }) => (issue === undefined ? `${kind}/` : `${kind}/${issue}-`),
          // The cursor goes to the end. All of it is selected otherwise, and typing replaces it.
          valueSelection: (name) => [name.length, name.length],
          validate: (name) =>
            name.includes(' ') ? 'A branch has no space in its name.' : undefined,
        })
      )
      .run({ title: 'New Branch' });

    // Escape, on whichever step. `answers.error` has the step and what was answered before it.
    if (!answers.ok) {
      return;
    }
    context.logger.info('new branch', { name: answers.value.name });
  });
});
```

A step is a `quickpickStep` or an `inputStep`, and the answers have the types of the
steps: `kind` is a `Kind` there, and `issue` can be missing. The rows, the first
value and the validation of a step are given the answers before it, and the rows
and the validation can be a promise. When the user goes back and changes an
answer, `skip` is asked again, and an answer that belongs to the path no longer
taken is dropped. `branch` goes on with different steps for different answers.

Going back loses nothing. A step that is asked again is as the user left it, with
the text in the box, the row highlighted or the ticks set. An input step whose
`value` is another one by then, because an answer before it changed, has the new one.

Leaving a wizard with Escape is not an error: `ok` is `false` then. An error that a
step throws is one. `run` rejects with a `WizardStepError`, which names the step, and
the command fails like any other. The question stays open while the user looks
something up in another window, unless `ignoreFocusOut` is `false`.

[Answering what a command asks](#answering-what-a-command-asks) shows how a test
goes through the steps.

### Opening the log

The extension's log is a channel of the Output panel with the application's name.
`context.logger` and `Log` write to it, and `LogChannel` opens it. The panel takes
the focus, unless `show` is given `{ preserveFocus: true }`.

<!-- sample: docs/samples/open-log.ts -->

```ts
import {
  LogChannel,
  defineCommandContract,
  defineModule,
  isCancellation,
} from '@kkdev92/vscode-ext-kit';

import { ProjectIndex } from './commands-and-services.js';

export const ShowLog = defineCommandContract<readonly [], void>({ id: 'sample.showLog' });
export const Reindex = defineCommandContract<readonly [], void>({ id: 'sample.reindex' });

export const logModule = defineModule('log', { uses: { channel: LogChannel } }, (module) => {
  // Something to ask of whoever reports a problem: run this, and copy what it shows.
  module.commands.handle(ShowLog, (_context, _args, { channel }) => {
    channel.show();
  });

  module.commands.handle(Reindex, {
    inject: { index: ProjectIndex },
    execute: async (context, _args, { channel, index }) => {
      try {
        await index.rebuild(context.signal);
      } catch (error) {
        if (isCancellation(error)) {
          throw error;
        }
        // What went wrong is in the log. The message says that it did, and
        // offers to go there.
        context.logger.error('the index was not rebuilt', error);
        const answer = await context.notify.error(context.l10n.t('The index was not rebuilt.'), {
          actions: [{ title: context.l10n.t('Show Log'), value: 'log' as const }],
        });
        if (answer === 'log') {
          channel.show();
        }
      }
    },
  });
});
```

In a test, `host.logChannel.shown` has an entry for each time the log was opened,
and `host.logs` has what was written to it.

## Translations

`context.l10n.t('…')` gives a text in the language VS Code runs in. The English
text is the key: VS Code looks for it in the bundle of its language, and shows the
English where there is no bundle or no such key. The texts of `package.json` have
keys of their own, between `%` signs. For Japanese that makes four files:

| File                       | What Is in It                                                    |
| -------------------------- | ---------------------------------------------------------------- |
| `package.json`             | `"l10n": "./l10n"`, and `"%command.publish%"` where a title was  |
| `package.nls.json`         | `{ "command.publish": "Publish" }`                               |
| `package.nls.ja.json`      | `{ "command.publish": "公開" }`                                  |
| `l10n/bundle.l10n.ja.json` | `{ "Draft": "下書き", "{0} is now: {1}": "{0} の状態: {1}", … }` |

<!-- sample: docs/samples/translations.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  type LocalizationService,
} from '@kkdev92/vscode-ext-kit';

// There is no `l10n` yet where a table like this one is written, so its texts are
// translated where they are shown. The function only marks them: it is what
// `vscode-ext-kit l10n --call translatable` looks for.
const translatable = (message: string): string => message;

const states = {
  draft: translatable('Draft'),
  published: translatable('Published'),
};

function describe(l10n: LocalizationService, name: string, state: keyof typeof states): string {
  // The text is written in the call, and what varies is a value beside it. With
  // `${name}` in the text, every name would ask for a translation of its own.
  return l10n.t('{0} is now: {1}', name, l10n.t(states[state]));
}

export const Publish = defineCommandContract<readonly [], void>({ id: 'sample.publish' });

export const publishingModule = defineModule('publishing', (module) => {
  module.commands.handle(Publish, (context) => {
    const { l10n, notify, status } = context;
    notify.info(describe(l10n, 'notes.md', 'published'), { wait: false });

    // A comment is for the translator, and it is part of the key. A word with two
    // meanings needs one, since its translations differ.
    status.flash(l10n.t({ message: 'Open', comment: 'The state of a file, not the verb' }));
  });
});
```

`context.l10n` also writes numbers, dates and counts the way that language does,
with `number`, `date`, `relativeTime` and `plural`. The script of a webview has no
service to ask. For that there is `@kkdev92/vscode-ext-kit/format`, which imports
nothing of VS Code: `formatNumberFor`, `formatDateFor`, `formatRelativeTimeFor` and
`pluralFor` do the same for the language they are given.

A message that is reworded loses its translation, and one that is added has none.
VS Code shows the English then, so the first to notice is someone who uses it in
that language. This compares the messages in the source with their translations, and
the keys of `package.json` with their texts:

```bash
npx vscode-ext-kit l10n --call translatable
```

It reads files and runs nothing of the extension, so it needs no build. It exits 1
with a list of

- the messages and keys without a translation, and the translations that nothing
  uses any more
- the translations whose placeholders are not those of the message, and the calls
  that give fewer values than their message has placeholders
- the keys of `package.json` without a text, which VS Code shows as they are
- what VS Code does not read: a bundle when `package.json` has no `"l10n"`, one for
  English, and, on Linux, one whose language is not in lower case

`--write` writes `l10n/bundle.l10n.json` from the source, with every message and its
comment. That is what translators and their tools start from. VS Code does not read
it, so it is compared only when it is there.

A message is found when it is written in the call. The service can have any name that
ends in `l10n`, or `localization`, and be reached in any way: `context.l10n.t`,
`this.#l10n.t`. `--call` adds a function of another name. The calls that take their
message from a variable, such as `states[state]` above, cannot be compared. They are
counted, and the first of them is named.

## Views: trees and webviews

<!-- sample: docs/samples/views.ts -->

```ts
import {
  BaseTreeDataProvider,
  defineCommandContract,
  defineModule,
  serviceToken,
  TreeItemCollapsible,
  Webviews,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';

interface FileNode extends TreeItemData {
  readonly path: string;
}

// A provider is plain logic: no `vscode` import, so a test drives it directly
// instead of through a mock of the platform.
class FileTree extends BaseTreeDataProvider<FileNode> {
  getRoots(): FileNode[] {
    return [
      {
        id: 'src',
        label: 'src',
        path: '/src',
        // A bare string is a theme icon id, which covers almost every row.
        icon: 'folder',
        collapsibleState: TreeItemCollapsible.Collapsed,
      },
    ];
  }

  getChildrenOf(element: FileNode): FileNode[] {
    return [
      {
        id: `${element.id}/index.ts`,
        label: 'index.ts',
        path: `${element.path}/index.ts`,
        icon: 'file',
      },
    ];
  }
}

const Tree = serviceToken<FileTree>('sample.fileTree');

export const OpenPreview = defineCommandContract<readonly [], void>({ id: 'sample.openPreview' });

export const viewsModule = defineModule('views', (module) => {
  module.services.singleton(Tree, () => new FileTree());

  // Created at activation and disposed with the application. The view is
  // disposed before the provider it renders, so nothing renders into a
  // half-torn-down tree.
  module.treeViews.add({
    id: 'sample.files',
    inject: { tree: Tree },
    resolveProvider: ({ tree }) => tree,
    options: { showCollapseAll: true },
  });

  // A webview view is registered now and filled in when the user first opens
  // it — which is when VS Code asks for its content.
  module.webviews.addView({
    id: 'sample.sidebar',
    options: { enableScripts: true },
    resolve: async (view) => {
      await view.setHtmlFromTemplate('media/sidebar.html', {
        title: 'Projects',
        cspSource: view.cspSource,
      });
    },
  });

  // A panel is opened from a handler through the injected service, and the
  // service is container-owned: a panel cannot outlive the extension.
  module.commands.handle(OpenPreview, {
    inject: { webviews: Webviews },
    execute: async (_context, _args, { webviews }) => {
      const panel = webviews.openPanel({ viewType: 'sample.preview', title: 'Preview' });
      await panel.setHtmlFromTemplate('media/preview.html', { title: 'Preview' });
    },
  });
});
```

A tree provider is plain logic — no `vscode` import — so it is testable on its
own, and the adapter turns each row's plain data into the platform's `TreeItem`.
A row in a list of search results can mark what matched, with `highlights`: for
each part of the label, where it starts and where it ends. A row that says too
little when it is read aloud takes an `accessibilityInformation`.
A view's `options` can also be a function. The host passes it the same services
as `resolveProvider` once per activation. For example, a favorites tree can use
`options: ({ favorites }) => ({ dragAndDrop: favorites.dragAndDrop })` to route
drops to the provider that owns this view's ordering.
A webview view is registered at activation and resolved lazily; a panel comes
from the injected service, which the container owns, so a panel still open at
shutdown closes with everything else.

### Using a tree view

Added by its `id`, a tree view is filled in and that is all. To go to a row of
it, to put a number on its icon or to read what the user has selected, declare it
with `defineTreeView`, add it with its provider, and inject its `token`:

<!-- sample: docs/samples/tree-view.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  defineTreeView,
  serviceToken,
  SimpleTreeDataProvider,
  type ManagedTreeView,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';

interface Task extends TreeItemData {
  children?: Task[];
}

class Tasks extends SimpleTreeDataProvider<Task> {}

// The type of a row is given here once. The provider, the row that `reveal`
// takes and the rows in `selection` are all held to it.
const TaskList = defineTreeView<Task>({ id: 'sample.tasks', canSelectMany: true });

const TaskRows = serviceToken<Tasks>('sample.taskRows');

export const AddTask = defineCommandContract<readonly [], void>({ id: 'sample.addTask' });
export const FinishTasks = defineCommandContract<readonly [], void>({ id: 'sample.finishTasks' });

function showCount(tasks: Tasks, list: ManagedTreeView<Task>): void {
  const open = tasks.getRoots().length;
  // `null` takes the number off the icon again. A field left out stays as it is.
  list.patch({ badge: open === 0 ? null : { value: open, tooltip: `${String(open)} open` } });
}

export const tasksModule = defineModule('tasks', (module) => {
  module.services.singleton(TaskRows, () => new Tasks());

  module.treeViews.add(TaskList, {
    inject: { tasks: TaskRows },
    provider: ({ tasks }) => tasks,
  });

  module.commands.handle(AddTask, {
    inject: { tasks: TaskRows, list: TaskList.token },
    execute: async (context, _args, { tasks, list }) => {
      const label = await context.ask.text({ prompt: 'What is there to do?' });
      if (label === undefined) {
        return;
      }
      const task: Task = { id: label, label };
      tasks.addItem(task);
      showCount(tasks, list);
      // Opens the view if it is closed, and goes to the row.
      await list.reveal(task, { focus: true });
    },
  });

  module.commands.handle(FinishTasks, {
    inject: { tasks: TaskRows, list: TaskList.token },
    execute: (_context, _args, { tasks, list }) => {
      for (const task of list.selection) {
        tasks.removeItem(task.id);
      }
      showCount(tasks, list);
    },
  });
});
```

The token injects a `ManagedTreeView`:

- `patch` changes the title, the dimmed description after it, the line of text
  above the rows and the badge. A title taken away with `null` goes back to the
  name in `package.json`
- `reveal` opens the view, brings a row into sight and selects it. To find a row
  that has not been on screen yet, VS Code asks the provider for its parent, so a
  provider of your own with nested rows needs `getParentOf`. Without it, `reveal`
  rejects for such a row. `SimpleTreeDataProvider` has it
- `show` opens the view without going to a row. With `{ preserveFocus: true }` the
  user goes on typing where they were
- `visible` and `selection` say what is on screen and selected now, and
  `onDidChangeVisibility`, `onDidChangeSelection`, `onDidExpandElement` and
  `onDidCollapseElement` tell when that changes. A subscription is yours to
  release: `context.resources.own(list.onDidChangeSelection(…))`

The provider of a view can inject the token of that same view. What it says
before the view exists is remembered, and shown once it does. After the
extension has stopped, every method does nothing, so work that finishes late has
nothing to check.

In a test, `host.treeViews.views` holds what each view was told, and its
`_select` and `_setVisible` act as the user.

### A long list in a tree

VS Code asks for a whole level of a tree at once, and shows the first row when it
has them all. `withPagination` hands over only so many, and a last row that asks for
more:

<!-- sample: docs/samples/tree-pages.ts -->

```ts
import {
  BaseTreeDataProvider,
  defineCommandContract,
  defineModule,
  serviceToken,
  withPagination,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';

const PAGE = 200;

export const ShowMore = defineCommandContract({ id: 'sample.showMore', title: 'Show More' });

class Results extends BaseTreeDataProvider<TreeItemData> {
  #rows: TreeItemData[] = [];
  #shown = PAGE;

  show(paths: readonly string[]): void {
    this.#rows = paths.map((path) => ({ id: path, label: path }));
    this.#shown = PAGE;
    this.refresh();
  }

  showMore(): void {
    this.#shown += PAGE;
    this.refresh();
  }

  getRoots(): TreeItemData[] {
    // When there are more rows than that, one more is added that runs the command.
    return withPagination(this.#rows, this.#shown, {
      label: `Show more (${String(this.#rows.length - this.#shown)} left)`,
      command: { command: ShowMore.descriptor.id, title: 'Show More' },
    });
  }

  getChildrenOf(): TreeItemData[] {
    return [];
  }
}

const ResultRows = serviceToken<Results>('sample.resultRows');

export const resultsModule = defineModule('results', (module) => {
  module.services.singleton(ResultRows, () => new Results());

  module.treeViews.add({
    id: 'sample.results',
    inject: { rows: ResultRows },
    resolveProvider: ({ rows }) => rows,
  });

  module.commands.handle(ShowMore, {
    inject: { rows: ResultRows },
    execute: (_context, _args, { rows }) => {
      rows.showMore();
    },
  });
});
```

Every such row has the same id, `LOAD_MORE_ID`, and an id occurs once in a tree. So
one level of a tree can be cut like this at a time.

### Using a webview view

Added by its `id`, a webview view is filled in when the user opens it, and that is
all. To send to it later, to put a number on its icon or to open it, declare it
with `defineWebviewView`, add it with its `resolve`, and inject its `token`. In
`package.json` its entry needs `"type": "webview"` either way, because VS Code
makes a tree view of one without it:

<!-- sample: docs/samples/webview-view.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  defineWebviewView,
  serviceToken,
  type ManagedWebview,
  type ManagedWebviewView,
  type WebviewRpcSchema,
} from '@kkdev92/vscode-ext-kit';

/** What the page and the extension say to each other. */
interface TaskSchema extends WebviewRpcSchema {
  hostRequests: { list: { params: undefined; result: readonly string[] } };
  hostEvents: { changed: readonly string[] };
}

export const TaskView = defineWebviewView<TaskSchema>({
  id: 'sample.tasks',
  enableScripts: true,
});

/** The open tasks, and the view that lists them. */
class TaskList {
  readonly #view: ManagedWebviewView<TaskSchema>;
  #tasks: readonly string[] = [];

  constructor(view: ManagedWebviewView<TaskSchema>) {
    this.#view = view;
  }

  /** Fills the view in, the first time and after the user took it away. */
  async fill(content: ManagedWebview<TaskSchema>): Promise<void> {
    // The page asks for what there is once its script runs.
    content.rpc.onRequest('list', () => this.#tasks);
    await content.setHtmlFromTemplate('media/tasks.html', { cspSource: content.cspSource });
  }

  add(task: string): void {
    this.#tasks = [...this.#tasks, task];
    // There is nobody to tell while the view has no content, and no need to.
    this.#view.current?.rpc.emit('changed', this.#tasks);
    // This is kept until there is a view to show it.
    const count = this.#tasks.length;
    this.#view.patch({ badge: { value: count, tooltip: `${String(count)} open tasks` } });
  }
}

const Tasks = serviceToken<TaskList>('sample.taskList');

export const AddTask = defineCommandContract<readonly [task: string], void>({
  id: 'sample.addTask',
});

export const tasksModule = defineModule('tasks', (module) => {
  // The service that fills the view in is given that same view.
  module.services.singleton(Tasks, {
    inject: { view: TaskView.token },
    create: ({ view }) => new TaskList(view),
  });
  module.webviews.addView(TaskView, {
    inject: { tasks: Tasks },
    resolve: (content, { tasks }) => tasks.fill(content),
  });

  module.commands.handle(AddTask, {
    inject: { tasks: Tasks, view: TaskView.token },
    execute: async (_context, [task], { tasks, view }) => {
      tasks.add(task);
      // Opens the view if the user has not, and leaves the focus where it is.
      await view.show({ preserveFocus: true });
    },
  });
});
```

VS Code asks for the content when the user first opens the view. When the view is
only hidden, by another view container or a closed side bar, that content stays.
The page is unloaded all the same, unless the declaration says
`retainContextWhenHidden`, and loaded again when the view comes back; what is
sent in between does not arrive. That is why the page above asks for the tasks
itself. When the view is taken away, by the user or by its `when` clause, its
content goes, and the next time there is a new one.

What the token injects is there all along:

- `current` is the content that is there now, to send to and to change, or
  `undefined`. Read it each time you use it
- `patch` changes the title, the description and the badge; `null` takes one
  away. What the view was told is kept, and given to each new content. VS Code
  shows none of it, the badge included, before the user has opened the view once
- `show` opens the view, whether or not the user has before
- `visible` and `onDidChangeVisibility` say whether it is on screen

`resolve` is told two things about the content it fills in, in its third
parameter, for a view that is added by its `id` too:

- `state` is what the content saved with `setState` the last time. It comes from
  the page, so have it [checked](#checking-what-a-page-sends) before you use it
- `signal` aborts when that content is taken apart. Hand it to a request whose
  answer is of no use to anyone after that

In a test, `host.webviews.views` holds what each view was told. `_reveal` opens it
as the user does, with the saved state if there is one, `_hide` takes it away, and
`_setVisible` hides it and brings it back.

### Using a panel

`Webviews.openPanel` returns a `ManagedWebviewPanel`, and a restorer is handed one
for a panel that came back with the window. Both go on being useful after the
content is set:

<!-- sample: docs/samples/webview-panel.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  serviceToken,
  Webviews,
  type ManagedWebviewPanel,
  type WebviewContentOptions,
  type WebviewService,
} from '@kkdev92/vscode-ext-kit';

const VIEW_TYPE = 'sample.report';

// Needed where the panel is opened and where VS Code brings it back, so it is
// written down once.
const CONTENT: WebviewContentOptions = { enableScripts: true, localResourceRoots: ['media'] };

/** The one report panel, whether it was opened here or came back with the window. */
class ReportPanel {
  readonly #webviews: WebviewService;
  #panel: ManagedWebviewPanel | undefined;

  constructor(webviews: WebviewService) {
    this.#webviews = webviews;
  }

  async open(): Promise<void> {
    if (this.#panel !== undefined) {
      // To the front of the column it is in, and the user goes on typing.
      this.#panel.reveal(undefined, { preserveFocus: true });
      return;
    }
    await this.fill(
      this.#webviews.openPanel({
        ...CONTENT,
        viewType: VIEW_TYPE,
        title: 'Report',
        icon: 'graph',
        preserveFocus: true,
      })
    );
  }

  async fill(panel: ManagedWebviewPanel): Promise<void> {
    this.#panel = panel;
    panel.onDidDispose(() => {
      this.#panel = undefined;
    });
    await panel.setHtmlFromTemplate('media/report.html', { cspSource: panel.cspSource });
  }

  finished(failures: number): void {
    this.#panel?.patch(
      failures === 0
        ? { title: 'Report', icon: 'pass' }
        : { title: `Report (${String(failures)} failed)`, icon: 'error' }
    );
  }
}

const Report = serviceToken<ReportPanel>('sample.report');

export const OpenReport = defineCommandContract<readonly [], void>({ id: 'sample.openReport' });

export const reportModule = defineModule('report', (module) => {
  module.services.singleton(Report, {
    inject: { webviews: Webviews },
    create: ({ webviews }) => new ReportPanel(webviews),
  });

  module.commands.handle(OpenReport, {
    inject: { report: Report },
    execute: (_context, _args, { report }) => report.open(),
  });

  // Runs when a window reopens with the panel in it.
  module.webviews.restorePanel({
    viewType: VIEW_TYPE,
    inject: { report: Report },
    options: CONTENT,
    restore: (panel, _state, { report }) => report.fill(panel),
  });
});
```

- `patch` changes the title and the icon of the tab. An icon is the id of a theme
  icon, or `{ light, dark }` with two files of the extension, and `null` takes it
  away
- `active`, `visible` and `column` say where the panel is, and
  `onDidChangeViewState` tells when that changes. `onDidChangeVisibility` tells
  only when the panel is shown or hidden
- `reveal` brings it to the front, in the column it is in or in another one.
  With `preserveFocus` the focus stays where it is, and `openPanel` takes that too

A panel that was left open comes back with the window, and VS Code starts the
extension for it when `package.json` says so. Most activation events are derived
from what the file contributes, but a panel is not contributed, so this one is
written out. Include this event in the root `activationEvents` array of
`package.json`. Otherwise the panel stays empty until another event starts the extension.

```json
{
  "activationEvents": ["onWebviewPanel:sample.report"]
}
```

The user can close a panel at any moment. From then on `patch` does nothing and
`visible` is `false`, so work that finishes late has nothing to check. `reveal`
throws, because a closed panel cannot be brought back: use `onDidDispose`, as
above, to know that another has to be opened.

VS Code saves with a panel what its content was allowed to do and load, and gives
that back when the window reopens. An earlier version of the extension may have
opened the panel, with what it needed then. `options` on `restorePanel` replaces
what was saved, so hand it what `openPanel` is given. The files of an icon are
saved too, and after an update they are still those of the earlier version: a
restorer that uses them sets the icon again with `patch`.

The second parameter of `restore`, which the report above has no use for, is what the
page itself saved with `setState`. [Checking what a page sends](#checking-what-a-page-sends)
fills a panel in from it.

### Messages between a page and the extension

A page and the extension send each other requests, which are answered, and events,
which are not. One interface names them all, and both sides are held to it. A protocol
adds a check on what the page sends. For the extension the messages are on `rpc`, of a
panel and of the content of a view:

<!-- sample: docs/samples/page-messages.ts -->

```ts
import {
  defineCommandContract,
  defineModule,
  defineWebviewProtocol,
  s,
  Webviews,
  type WebviewRpcSchema,
} from '@kkdev92/vscode-ext-kit';

import { ProjectIndex } from './commands-and-services.js';

/** What the page and the extension say to each other. */
export interface ProjectMessages extends WebviewRpcSchema {
  hostRequests: { rebuild: { params: { force: boolean }; result: number } };
  hostEvents: { counted: number };
}

/** The same, with a check on what the page sends. */
const ProjectProtocol = defineWebviewProtocol<ProjectMessages>({
  hostRequests: { rebuild: s.object({ force: s.boolean() }) },
});

export const OpenProjects = defineCommandContract<readonly [], void>({
  id: 'sample.openProjects',
});

export const projectPageModule = defineModule('projectPage', (module) => {
  module.commands.handle(OpenProjects, {
    inject: { webviews: Webviews, index: ProjectIndex },
    execute: async (_context, _args, { webviews, index }) => {
      const panel = webviews.openPanel({
        viewType: 'sample.projects',
        title: 'Projects',
        enableScripts: true,
        protocol: ProjectProtocol,
      });
      // This `context` is the request's. The command that opened the panel has
      // ended long before the user presses the button in it.
      panel.rpc.onRequest('rebuild', async ({ force }, context) => {
        const question = context.l10n.t('Read every project again?');
        if (force && !(await context.notify.confirm(question))) {
          return index.count();
        }
        return index.rebuild(context.signal);
      });
      await panel.setHtmlFromTemplate('media/projects.html', { cspSource: panel.cspSource });
      panel.rpc.emit('counted', index.count());
    },
  });
});
```

The script of the page has the other end:

<!-- sample: docs/samples/page-script.ts -->

```ts
import { createWebviewRpcClient } from '@kkdev92/vscode-ext-kit/webview-client';

import type { ProjectMessages } from './page-messages.js';

const rpc = createWebviewRpcClient<ProjectMessages>();
const button = document.querySelector('button');
const status = document.querySelector('output');

const show = (text: string): void => {
  if (status !== null) status.textContent = text;
};

rpc.onEvent('counted', (projects) => {
  show(`${String(projects)} projects`);
});

button?.addEventListener('click', (event) => {
  // After a minute the page gives up, and the extension is told to stop.
  rpc.request('rebuild', { force: event.shiftKey }, { timeoutMs: 60_000 }).then(
    (projects) => {
      show(`${String(projects)} projects`);
    },
    (error: unknown) => {
      show(String(error));
    }
  );
});
```

It is bundled for the page, apart from the extension, and takes only the type from it.
A request is named after the side that answers it and an event after the side that sends
it, so the extension answers `hostRequests` and sends `hostEvents`. The page answers
`webviewRequests` and sends `webviewEvents`.

What a page asks for runs as an operation, as the call of a command does. Its handler is
handed the same `context`, with a logger, progress, `notify` and `ask`. The `signal` in
it aborts when the page gives the request up, when the webview goes away and when the
extension stops. An error that the handler throws is in the log, and the `request` of the
page ends with it.

A handler of `onEvent` has no context, and nobody hears how it went. Work that takes time
is better asked for with a request, or handed to `Operations.run`.

### Checking what a page sends

The interface holds both sides to it while they are compiled. What arrives later is a
message that any script in the page can send, or a state that an earlier version of the
extension saved. `defineWebviewProtocol` takes a schema for each of these, and
TypeScript names the one that is missing:

- `hostRequests` has one for the `params` of each request
- `webviewEvents` has one for each event
- `webviewRequests` has one for each `result`, which is the answer of the page
- `state` is one for what the page saves with `setState`, if the interface has a `state`

What carries `null` or nothing has none, and neither has what the extension sends.
`openPanel`, `restorePanel` and `defineWebviewView` take the protocol, and the types of
the messages with it. The page of this panel saves which file it shows, and a panel that
VS Code brings back is filled in from that:

<!-- sample: docs/samples/page-state.ts -->

```ts
import {
  defineModule,
  defineWebviewProtocol,
  s,
  type WebviewRpcSchema,
} from '@kkdev92/vscode-ext-kit';

/** The page shows one file, and saves which. */
interface ViewerMessages extends WebviewRpcSchema {
  hostEvents: { show: string };
  state: { file: string };
}

export const ViewerProtocol = defineWebviewProtocol<ViewerMessages>({
  state: s.object({ file: s.string({ minLength: 1 }) }),
});

export const viewerModule = defineModule('viewer', (module) => {
  module.webviews.restorePanel({
    viewType: 'sample.viewer',
    protocol: ViewerProtocol,
    restore: async (panel, state) => {
      // Checked before this runs: `state` names a file, or there is none to use.
      if (state === undefined) {
        panel.dispose();
        return;
      }
      await panel.setHtmlFromTemplate('media/viewer.html', { cspSource: panel.cspSource });
      panel.rpc.emit('show', state.file);
    },
  });
});
```

What fails its check reaches no handler. A request of the page ends with an error that
says why, such as `Invalid params of "rebuild" (params.force: must be a boolean).` An
event is dropped, and a state is `undefined`, as if the page had saved none. The log has
a warning for each of them. When it is the answer of the page that fails, the `request`
of the extension rejects.

Such an error is for whoever maintains the page, and it is in English. What a person
typed into the page can be wrong while the page is right, so let its schema take any
text, and have the handler say what is wrong with it.

A handler is given what the schema returns, so a field that `s.object` does not know is
gone by then. As for [command arguments](#command-arguments), any synchronous
[Standard Schema](https://standardschema.dev/) can take the place of `s`.

Without a protocol nothing is checked: `openPanel<ProjectMessages>({ … })` gives the
types alone. What `onMessage` hands on, the raw messages, is never checked.

### Writing a page in code

The pages above are files of the extension, filled in by `setHtmlFromTemplate`. One
that is put together in code goes in with `setHtml`:

<!-- sample: docs/samples/page-in-code.ts -->

```ts
import {
  createWebviewHtml,
  defineCommandContract,
  defineModule,
  escapeHtml,
  generateCSP,
  generateNonce,
  Webviews,
} from '@kkdev92/vscode-ext-kit';

export const ListFiles = defineCommandContract({
  id: 'sample.listFiles',
  title: 'List the Open Files',
});

export const filesModule = defineModule('files', (module) => {
  module.commands.handle(ListFiles, {
    inject: { webviews: Webviews },
    execute: (context, _args, { webviews }) => {
      const panel = webviews.openPanel({
        viewType: 'sample.files',
        title: 'Open files',
        enableScripts: true,
      });
      // `body` goes in as it is, and a file can have a `<` in its name.
      const rows = context.editors
        .documents()
        .map(({ uri }) => `<li>${escapeHtml(uri.fsPath)}</li>`);
      // Only a script that carries this value runs, and it is a new one each time.
      const nonce = generateNonce();
      panel.setHtml(
        createWebviewHtml({
          title: 'Open files',
          csp: generateCSP(panel, { nonce }),
          nonce,
          scripts: [panel.asWebviewUri('media/files.js')],
          body: `<ul>${rows.join('')}</ul>`,
        })
      );
    },
  });
});
```

`createWebviewHtml` writes the document around the `body`: the title, the styles, the
scripts and the policy. `generateCSP` is that policy. The page runs the scripts that
carry the nonce, takes styles, fonts and images from the extension, and loads
nothing else. An option lets in what a page needs beyond that, such as `connectSrc`
for a server it talks to. `escapeHtml` belongs around every text in the `body` that is
not your own: a file name, a setting, what the user typed.

## Testing

The Test Host runs your **production plan** against fakes. Not a stub of your
extension: the same compiled plan, with one fake per capability port. Every fake
and its real adapter share a single contract suite, so a fake that drifts from
VS Code fails this repo's own build.

Vitest needs one thing before the first test. A test imports your extension, the
extension imports this package, and this package imports `vscode`, which exists
only inside VS Code. Merge `vscodeExtKitVitestConfig` into your configuration, and
all of them get a stand-in:

<!-- sample: examples/starter/vitest.config.mts -->

```ts
import { vscodeExtKitVitestConfig } from '@kkdev92/vscode-ext-kit/testing/vitest-config';
import { defineConfig, mergeConfig } from 'vitest/config';

// `vscode` exists only inside VS Code. This gives a stand-in to whatever imports
// it, the kit included; without it a test stops at "Cannot find package 'vscode'".
export default mergeConfig(
  vscodeExtKitVitestConfig,
  defineConfig({ test: { include: ['tests/**/*.test.ts'] } })
);
```

After that, a test imports the extension and runs it:

<!-- sample: docs/samples/testing.ts -->

```ts
import { createTestHost } from '@kkdev92/vscode-ext-kit/testing';

import { CountProjects, ProjectIndex } from './commands-and-services.js';
import { app } from './extension.js';

// The *production* plan, on fakes. Not a rebuild of it for testing: `app.plan`
// is the very object the extension host would run, and starting it here reaches
// no VS Code API.

export async function countsProjects(): Promise<number> {
  const host = createTestHost({ plan: app.plan });
  await host.start();

  const count = await host.application.commands.execute(CountProjects);

  await host.stop();
  // Nothing left registered or undisposed: the assertion that catches a leak
  // introduced three refactors from now.
  const leaks = host.leaks();
  if (leaks.registrations !== 0 || leaks.resources !== 0) {
    throw new Error('the application leaked');
  }
  return count;
}

export async function countsWithAStubbedIndex(): Promise<number> {
  const host = createTestHost({
    plan: app.plan,
    // Replace one singleton; the rest of the graph is untouched, and the plan
    // itself is not modified. The token is the one the module registered, so it
    // is imported: a second one with the same id would be a different service.
    configureServices: (services) => {
      services.replaceSingleton(ProjectIndex, () => ({
        count: () => 99,
        rebuild: () => Promise.resolve(99),
      }));
    },
  });
  await host.start();

  const count = await host.application.commands.execute(CountProjects);

  await host.stop();
  return count;
}

export async function readsASetting(): Promise<void> {
  const host = createTestHost({ plan: app.plan });
  // Arrange a scoped value the way VS Code would resolve it, then report the
  // change with the leaf key VS Code actually reports.
  host.settings._set('sample.projects', 'enabled', 'globalValue', false);
  await host.start();
  host.settings._fireChange(['sample.projects.enabled']);
  await host.stop();
}
```

Code of yours that calls `vscode` directly gets the same stand-in. Its functions
are `vi.fn()`, so a test imports `vscode` too and looks at the calls. It has only
the part of the API that `createVSCodeMock` lists, and with another test runner
that function, from `@kkdev92/vscode-ext-kit/testing`, is how to build one. A mock
declared in the test file alone does not reach this package.

The Test Host does not reproduce VS Code. Anything that depends on what VS Code
does _with_ what you hand it — rather than on what it hands back — needs a real
Extension Host test.

`host.leaks()` reports what the framework still owns after `stop()` — three
counts, and the assertion worth writing at the end of every host test. When one
of them is not zero, `host.inspect()` says what: the scope trees, naming the
module, hosted service or operation that still holds an entry, plus the hosted
services that never stopped and the operations that never settled.

The host is for modules. A class or a function that takes a service is tested
without one when the fake can stand in for that service itself:
`createFakeWorkspace`, `createFakeClipboard` and `createFakeLogChannel` can. The
other fakes stand one level lower, for what VS Code does, and the host has one of
each: `host.settings`, `host.notifications`, `host.editors` and so on.

### Answering what a command asks

A command that shows a picker waits for a person, and a test has none. Say what
they are going to do before you run it:

<!-- sample: docs/samples/testing-answers.ts -->

```ts
import { defineExtension } from '@kkdev92/vscode-ext-kit';
import { createTestHost } from '@kkdev92/vscode-ext-kit/testing';

import { Sync, uiModule } from './ui.js';

export async function syncsWhatWasChosen(): Promise<void> {
  // One module on its own. The plan of the whole extension does as well.
  const { plan } = defineExtension({ name: 'Sample', modules: [uiModule] });
  const host = createTestHost({ plan });
  await host.start();

  // What the user is going to do goes in first: here, the label they pick.
  host.quickInput._respondWith('Changed only');
  const synced = await host.application.commands.execute(Sync);

  // The second time, they press Escape.
  host.quickInput._respondWith(undefined);
  const syncedAgain = await host.application.commands.execute(Sync);

  await host.stop();

  // The fakes have kept what was shown.
  const asked = host.quickInput.quickPicks.map((pick) => pick.title);
  const told = host.notifications.shown.map((notification) => notification.message);
  if (!synced || syncedAgain || asked.length !== 2 || told.join() !== 'Sync finished') {
    throw new Error('the command did not do what was asked');
  }
}
```

A string is the label of a row, or the text for an input box. A list of labels is
for a picker that takes several rows, and a function chooses by anything else a
row has, such as the `value` given to `toPickItem`. `undefined` is Escape. The
buttons of a notification are answered the same way, by position:
`host.notifications._respondWith(0)`.

Each input takes one answer, in the order they were queued, so a wizard is one
line per step. An input box takes the next one when its validation turns a text
down. An answer that fits nothing makes the command reject, and the error names
the rows there were.

An input with no answer stays open, and `host.quickInput.quickPicks` and
`host.quickInput.inputBoxes` drive it by hand: press one of its buttons, move
the highlight, or read the validation message.

## Diagnostics

The framework narrates its own lifecycle. Pass `onDiagnostic` and you get every
transition as it happens: `application.starting` / `running` / `stopping` /
`stopped` / `failed`, `application.preflight.error` and `.warning`,
`module.binding` / `bound` / `failed` / `rollbackFailed`, `hostedService.*`,
`operation.started` / `completed` / `cancelled` / `failed`, and the
suppressions the notification and settings layers report.

<!-- sample: docs/samples/diagnostics.ts -->

```ts
import { defineExtension } from '@kkdev92/vscode-ext-kit';
import type { HostDiagnostic } from '@kkdev92/vscode-ext-kit';

import { projectsModule } from './commands-and-services.js';

/** The last few lifecycle events, for a "report an issue" command to attach. */
const recent: HostDiagnostic[] = [];

export const app = defineExtension({
  name: 'Sample',
  modules: [projectsModule],
  // Called synchronously as the host starts, binds modules, runs operations and
  // stops. Keep it cheap: it is not awaited, and an exception here is swallowed
  // rather than allowed to affect the lifecycle it is watching.
  onDiagnostic: (diagnostic) => {
    recent.push(diagnostic);
    if (recent.length > 100) {
      recent.shift();
    }
  },
});

/**
 * `application.shutdownTimeout` is the one worth reading first.
 *
 * It means the stop budget ran out and the remaining work was abandoned rather
 * than awaited. `details` says which phase ran out, how long it waited, which
 * hosted service was being stopped, which operations never settled, and which
 * resource scopes still held entries — ids and counts, never arguments or
 * payloads.
 */
export function unfinishedAtShutdown(): readonly HostDiagnostic[] {
  return recent.filter((diagnostic) => diagnostic.event === 'application.shutdownTimeout');
}
```

The event name is a string and `details` is plain data, so this is a stream to
log, count or attach to a bug report — not an event bus. Delivery is
best-effort by design: a listener that throws is ignored, and nothing waits for
one.

### When preflight says no

Preflight is the other place the framework tells you something went wrong, and
it does so by throwing: `defineExtension` at import time for a structural
problem, `activate` for a host that does not meet a module's requirements. The
error is a `PreflightError`, and it carries every problem it found rather than
the first — each with a stable `code`, the `subject` it is about and, where a
module declared it, the `moduleId`.

<!-- sample: docs/samples/preflight.ts -->

```ts
import { PreflightError } from '@kkdev92/vscode-ext-kit';

/**
 * Turns a preflight failure into lines a person can act on.
 *
 * `defineExtension` throws before VS Code is touched, with every problem it
 * found rather than the first. Each problem carries a stable `code` — for a
 * script or a test to branch on — and a `message` that says the same thing to
 * a person. Anything else is rethrown untouched.
 */
export function explainPreflight(error: unknown): readonly string[] {
  if (!(error instanceof PreflightError)) {
    throw error;
  }
  return error.problems.map((problem) =>
    problem.moduleId === undefined
      ? `${problem.code}: ${problem.message}`
      : `${problem.code} in ${problem.moduleId}: ${problem.message}`
  );
}

/**
 * The one check a CI step usually wants: did the graph change shape?
 *
 * A captive dependency — a singleton holding a transient — is the kind of
 * mistake that only shows up as a stale value weeks later. Preflight reports
 * it at import time, and the code makes it a one-line gate.
 */
export function holdsATransientCaptive(error: unknown): boolean {
  return (
    error instanceof PreflightError &&
    error.problems.some((problem) => problem.code === 'SERVICE_CAPTIVE_DEPENDENCY')
  );
}
```

The message still lists every problem as a sentence, so nothing changes for a
reader of the console. The codes are for everything else: a test that asserts a
plan is well-formed, a CI step, an editor integration. They are listed on
`compileApplication` and on `RuntimeIssue`.

`application.shutdownTimeout` deserves the special attention above because it is
the one event that reports something the framework could not do. VS Code races
every extension's deactivation against a few seconds and then exits; the
framework's own budget sits inside that, and past it pending work is abandoned.
Knowing _which_ work is the difference between a mystery and a fix.

### The plan, as data

Diagnostics say what is happening; `describePlan` says what was declared. It
turns a compiled plan into JSON — module ids, service tokens and the edges
between them, command ids and titles, settings keys and defaults, watcher
globs, view ids — with nothing callable in it.

<!-- sample: docs/samples/describe-plan.ts -->

```ts
import { describePlan } from '@kkdev92/vscode-ext-kit';

import { app } from './extension.js';

/**
 * What this extension registers, as JSON.
 *
 * Commit the output and a pull request shows the topology change beside the
 * code change: a new command, a service that gained a dependency, a watcher
 * whose glob moved. Deterministic, so a diff means a declaration changed.
 */
export function planAsJson(): string {
  return JSON.stringify(describePlan(app.plan), null, 2);
}

/** Every command in the plan, with the module that declared it. */
export function commandOwners(): readonly string[] {
  return describePlan(app.plan).commands.map((command) => `${command.id} (${command.moduleId})`);
}

/**
 * The service graph as edges, which is most of what a dependency diagram is.
 *
 * Token ids, not token objects: the description carries nothing callable, so
 * there is nothing here to resolve or mutate.
 */
export function serviceEdges(): readonly string[] {
  return describePlan(app.plan).services.flatMap((service) =>
    Object.values(service.dependencies).map((dependency) => `${service.token} -> ${dependency}`)
  );
}
```

It is deterministic and in declaration order, so the output is worth
committing: a diff in the file means a declaration changed, which is the
review question `git diff` on a large module rarely answers directly. The same
document is what a manifest cross-check and a dependency diagram want, and it
is the honest answer to "what does this extension actually register?" for
anyone — or anything — reading the codebase for the first time.

Secret _keys_ appear, because a declared key is metadata the source already
states in the clear. Secret values do not exist at plan time.

The same document is available without writing code: `npx vscode-ext-kit plan
./out/extension.js` prints it, `--format mermaid` or `--format dot` draws the
modules, services and edges, and `--check` turns a preflight failure into an
exit code and a list of problems — the shape a CI step wants.
`npx vscode-ext-kit manifest ./out/extension.js` compares the commands, settings
and views of the same plan with `package.json` — the comparison
`assertManifestMatches` makes, from the command line — and `--apply` adds the
commands and settings the manifest is missing, with placeholders where a person
has to write the words, and [what an entry needs to work](#keeping-packagejson-honest).
The checks a test opts in to, such as keybindings, stay in the test.

## Keeping package.json honest

VS Code reads the manifest before any extension code runs, so `src` and
`package.json` can never collapse into one file. What overlaps is small and
mechanical, and this is the check that keeps it from drifting.

<!-- sample: docs/samples/manifest.ts -->

```ts
import {
  defineCommandContract,
  defineExtension,
  defineModule,
  defineSettings,
  setting,
  type TreeItemLike,
} from '@kkdev92/vscode-ext-kit';
import { assertManifestMatches, declaredContributions } from '@kkdev92/vscode-ext-kit/testing';

// VS Code reads package.json before any extension code runs, so the manifest
// and `src` can never collapse into one file. What overlaps is small and
// mechanical -- ids, types, defaults, enum values, numeric bounds, scopes --
// and this is the check that keeps the two from drifting apart there.
const Settings = defineSettings({
  section: 'sample',
  values: {
    limit: setting.number({ default: 10, minimum: 1 }),
    mode: setting.enum({ values: ['fast', 'thorough'], default: 'fast' }),
  },
});

const Refresh = defineCommandContract<readonly [], void>({ id: 'sample.refresh' });

const projects = defineModule('projects', (module) => {
  module.settings.add(Settings);
  module.commands.handle(Refresh, () => undefined);
  module.treeViews.add({
    id: 'sample.projects',
    // A provider of your own goes here; this one shows an empty view.
    resolveProvider: () => ({ getTreeItem: (row: TreeItemLike) => row, getChildren: () => [] }),
  });
});

// The export of the extension's entry module, which a test can import: nothing
// here touches VS Code until `activate` runs.
export const app = defineExtension({ name: 'sample', modules: [projects] });

// Call this from whichever test runner you use, with the parsed package.json
// (`JSON.parse(readFileSync('package.json', 'utf8'))`). It has no runner
// dependency of its own, and it throws once -- naming every disagreement and
// printing the JSON to paste, so the fix is always "update the manifest".
export function checkManifest(manifest: unknown): void {
  assertManifestMatches(manifest, {
    // Every command, settings group, view and restored panel the modules
    // declare, read off the plan. Listing them again here would be a second copy
    // to keep in step by hand, and the copy that falls behind is the one this
    // check trusts.
    ...declaredContributions(app.plan),
    // Opting in checks that every contributed keybinding binds a command the
    // plan declares. VS Code accepts one naming a command nothing registers
    // and then does nothing when the key is pressed; `allow` is for the
    // built-ins an extension deliberately puts a key on.
    keybindings: { allow: ['workbench.action.files.save'] },
    // Opting in checks that `engines.vscode` admits no VS Code older than this
    // package runs on. Nothing else compares the two, so without it a range
    // left behind after the package raises its floor goes unnoticed.
    engines: true,
  });
}
```

`declaredContributions` reads the commands, settings groups, views and restored
panels off the plan, so the test names none of them and a command added to a
module is asked of the manifest without anyone remembering to. The lists can still
be written out — `commands`, `settings` and `views` take contracts,
`defineSettings` results and view ids — and that is how to add what the manifest
contributes and the plan cannot know about, such as a view created through a raw
registration: spread the result and extend the list.

Of a numeric setting it compares the bounds as well as the type and the
default. `setting.number({ default: 10, minimum: 1 })` rejects a 0, so the
manifest has to say `"minimum": 1` too; without it the Settings editor takes the
0 without complaint and the extension reads its default instead. An `enum` whose
values are all within the bounds says as much. A bound only the manifest states is
left alone, as an `enum` only the manifest states is.

An entry can also be there and not be enough. VS Code installs the extension all the
same, and what is missing shows when somebody uses it, so these are compared too:

- a view that is a webview needs `"type": "webview"`, or it becomes a tree view
- a command whose `args` turn away a call without arguments has to be hidden from
  the Command Palette, which passes none
- a panel that is restored needs its `onWebviewPanel:` activation event, or it
  stays empty. `onStartupFinished` or `*` does as well, since they start the
  extension in every window

Nothing is generated in either direction. Generating TypeScript from the
manifest cannot produce the argument types a command contract exists for, and
generating the manifest from TypeScript turns `package.json` into a file a human
still has to hand-edit. Verifying the overlap costs one test and leaves both
files written by the people who own them.

The comparison is also available as data: `diffManifest` returns every
disagreement with the contribution point it concerns, which side is missing it
— or `drift`, when both have it and disagree — the id, and the JSON that would
settle it when the fix is mechanical. The assertion above is built on it.

Of a keybinding it reads the command id and nothing else. That much is worth
checking because VS Code does not: an entry naming a command nothing registers
passes validation, is given a weight, and does nothing at all when the key is
pressed, so renaming a command and missing the manifest leaves a shortcut that
fails in silence. The key, `when` and `args` remain the manifest's, and so does
the order of the entries — which is what decides the winner when several share
a key, so an extension that leans on that order needs an assertion of its own.

`engines: true` adds the one check whose authority is this package rather than
`src`: that `engines.vscode` admits no VS Code older than this package runs on.
npm reads only the `node` and `npm` engines of a dependency, and `vsce` compares
`engines.vscode` with the extension's own `@types/vscode`, so nothing else
notices an extension that kept its range when this package raised its floor —
it goes on installing on a VS Code that lacks what this package calls. The range
is read the way VS Code reads it, and a value VS Code would refuse to load, such
as `*`, fails as well.

## The escape hatch

<!-- sample: docs/samples/raw-registration.ts -->

```ts
import * as vscode from 'vscode';

import { Localization, defineModule } from '@kkdev92/vscode-ext-kit';

// The escape hatch, for a VS Code API this package has no model for. A hover
// provider is the case that earns one: there is no declaration for it, and
// inventing a general-purpose model to register a single provider would be the
// worse trade.
//
// What `raw.register` buys over calling `vscode` from anywhere is that the
// registration stays owned -- it goes into the module's scope, unwinds through
// the same `deactivate`, rolls back if activation fails later, and shows up in
// the compiled plan instead of hiding in a feature file.
export const hoverModule = defineModule('hover', (module) => {
  module.raw.register({
    id: 'sample.wordCountHover',
    inject: { l10n: Localization },
    // Synchronous by contract: activation binds modules transactionally, so a
    // bind that returned a promise could still be mutating a scope after that
    // transaction committed. A thenable return is rejected at runtime too.
    bind: ({ registrations, logger }, { l10n }) => {
      // `own` takes the platform's disposable. Nothing else has to remember it.
      registrations.own(
        vscode.languages.registerHoverProvider(
          { scheme: 'file' },
          {
            provideHover(document, position) {
              const range = document.getWordRangeAtPosition(position);
              if (range === undefined) {
                return undefined;
              }
              const word = document.getText(range);
              logger.trace('hover', { length: word.length });
              return new vscode.Hover(l10n.t('{0} characters', String(word.length)), range);
            },
          }
        )
      );
    },
  });
});
```

The goal is not that no code outside the framework exists — it is that every
place you left it is searchable, owned, and unwound with everything else.

## Publishing an API

Some extensions are consumed by other extensions. The built-in Markdown preview
reads `extendMarkdownIt` off a plugin extension; anything else reads
`extensions.getExtension(id).exports`. Either way VS Code takes the value from
whatever `activate` resolves to.

That value is normally built from services, and services do not exist until the
application has started — so without a declaration the only way to produce one
is a mutable module variable that a hosted service fills and `activate` reads
back, hoping it did. `exports` is that declaration: the framework builds the
value after every hosted service has started, from the same instances the rest
of the application got, and resolves `activate` to it.

<!-- sample: docs/samples/extension-api.ts -->

```ts
import { defineExtension } from '@kkdev92/vscode-ext-kit';

import { CountProjects, ProjectIndex, projectsModule } from './commands-and-services.js';

// Some extensions publish an API: another extension reads it off
// `extensions.getExtension(id).exports`, and the built-in Markdown preview
// reads `extendMarkdownIt` the same way. VS Code takes it from whatever
// `activate` resolves to.
//
// That value has to be built from services, and services do not exist until the
// application has started -- so declaring it is what lets the framework build it
// at the one moment it can. `create` runs after every hosted service has
// started, with the same instances everything else got.
export const app = defineExtension({
  name: 'Sample',
  modules: [projectsModule],
  exports: {
    inject: { index: ProjectIndex },
    // No annotations: `index` is typed from `inject`, and `activate` resolves to
    // whatever this returns.
    create: ({ index }) => ({
      count: (): number => index.count(),
      rebuild: (signal: AbortSignal): Promise<number> => index.rebuild(signal),
    }),
  },
});

// Resolves to `{ count(): number; rebuild(signal): Promise<number> }`.
export const activate = app.activate;
export const deactivate = app.deactivate;

export const countProjects = (): Promise<number> => app.commands.execute(CountProjects);
```

Nothing else gains access to the container. The framework resolves the
declaration; a service is still reachable only where it was declared.
