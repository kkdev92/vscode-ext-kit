# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
From 1.0.0 onward this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Pre-1.0 releases followed it in spirit; their breaking changes are marked **Breaking**.

A major release is one that code written against the previous release can break
on: an export removed or renamed, a signature narrowed, or a behaviour changed
that callers may rely on. After 7.0.0, raising the VS Code floor
(`engines.vscode`) is not treated as one: it ships in a minor release whose entry
opens with it, and the README's Platform Requirements says what an extension has
to do then. A union this package returns can also gain a member in a minor
release; the entry says so, because an exhaustive `switch` over it needs the new
case.

## [Unreleased]

## [7.10.1] - 2027-01-01

**Waits that end, cleanup that runs, and positions that agree with VS Code.** No
export is added, removed or renamed, and the VS Code and Node.js requirements are
unchanged. An extension needs no change for this version. A test of one can:
`createFakeEditor` answers for the end of a line as VS Code does, so a test that
leaned on the earlier answers fails now.

### Fixed

- An attempt of `retry` that has a `timeoutMs`, and fails before the time is up, is told
  to stop before the next one begins, as an attempt without a limit is. Its `signal`
  never aborted, so what the attempt had started went on beside the next one.
- `withTimeout` ends when the operation itself aborts the external signal before its
  first `await`. It waited for good, past the time limit as well.
- `debounce` and `throttle` keep a wait of `Infinity`, or of more than 24.8 days, without
  waking up. A platform timer fires after 1 ms then, and it was started again each time
  for as long as a call was pending. The `debounceDelay` of a watcher goes the same way.
- An activation that fails ends within the shutdown budget, 3 seconds unless `shutdown`
  says otherwise. A hosted service whose `stop` never settled, or a resource that never
  closed, kept `activate` pending for good, and the error behind it was not reported.
  `application.shutdownTimeout` names what was left behind, as it does for a stop.
- What an application holds in `resources` is released although its hosted services used
  up the shutdown budget. The cleanup was skipped then, and a child process that it would
  have ended went on. It is started now, and not waited for.
- A watcher whose `patterns` overlap reports what happened to a file once. VS Code tells
  the watcher of every pattern that matches it, and the copies were folded together with
  the events: a file that came and went inside one batch was reported as deleted, and one
  that was replaced as created instead of changed.
- An offset between the CR and the LF of a line break is the end of that line for
  `positionsAt` and `rangeOfOffsets`, as it is for VS Code. They gave a position one past
  the last character, and `/$/gm` finds such an offset in every line of a CRLF document.
- `createFakeEditor` moves a position that the document does not have to the end of its
  line, as VS Code does. A range up to character 9999 was the rest of the document there
  and not of the line, for reading and for an edit. An edit through the editor of a closed
  document is rejected, and a selection set there is not reported. A test that leaned on
  the old answers fails now, as the extension would in VS Code.

## [7.10.0] - 2026-12-25

**A wizard that is as the user left it when they go back, a rule for a command that
is called again while it runs, questions that close with the operation that asked
them, and pages of a webview whose requests are operations and can be checked.** The
VS Code and Node.js requirements are unchanged. No export is removed or renamed and
no signature is narrowed, but some of the changes can make what passed fail. A test
that goes back in a wizard, or that accepts a fake picker in which it selected
nothing, can get another answer than before. `OperationKind` gains
`webview-request`, so an exhaustive `switch` over it needs the case. The log has an
error when a request of a page fails. A double in the place of `QuickInput` is
handed a `signal` with every call of `context.ask`, and an object written by hand to
stand in for `QuickInputService` may need its return types to follow.

### Added

- `defineWebviewProtocol` puts a check on what the page of a webview sends: the `params`
  of its requests, its events, its answers and the state that it saved. It is written
  for the interface that names the messages, and TypeScript asks for a schema for each
  of them. `openPanel`, `restorePanel` and `defineWebviewView` take it as their
  `protocol`, and the types of the messages with it. What fails its check reaches no
  handler: a request is answered with the error, an event is dropped, a state is
  `undefined`, and the log has a warning. Without a protocol nothing is checked, as
  before.
- `WebviewRpcSchema` has a `state`, the type of what the page saves with `setState`. A
  restorer and the `resolve` of a view are handed that type once a protocol checks it.
- `whileRunning` in the registration of a command says what a call does that comes while
  an earlier one runs, as when a key is pressed twice. `'join'` gives it the result of
  the run there is, `'restart'` cancels that run and starts again, and `'queue'` lets it
  wait. Left out, the two run side by side as before. The registration object needs no
  `inject` any more, and `describePlan` lists the rule with the command.
- `inputStep` takes a `valueSelection`, as `text` does: the part of the text that is
  selected when the box opens. With `(name) => [name.length, name.length]` typing goes
  on after a default instead of replacing it.
- The `picker` that the callbacks of `one` and `many` are handed takes `activeItems`,
  which moves the highlight to a row and scrolls to it.

### Changed

- What a page asks for runs as an operation, as the call of a command does. The second
  argument of a handler of `rpc.onRequest` is an `OperationContext`: beside the `signal`
  that it had there are a logger, progress, `notify` and `ask`. An error it throws is in
  the log too, as `operation failed`. Before, only the page heard of it. A request that
  comes while the extension stops is turned away. `OperationKind` has a new member for
  these, `'webview-request'`. This goes for the panels and the views of an application.
  `createWebviewRpc`, over a webview of your own, is as it was.
- A step of a wizard that the user comes back to is as they left it: the text is in
  the box, the row is highlighted, the ticks are set. It opened empty or with its
  default, so to look at the step before cost what had been entered since. Where the
  default is another one by then, because an answer before it changed, the box has
  that. A test that goes back and forward again finds the text in the box, so one that
  accepts it as it is gets another answer than before.
- The `_accept()` of a fake picker takes the highlighted row where one can be picked,
  as Enter does. It took none, and the picker stayed open.
- What a handler asks through `context.ask` closes when its operation is cancelled: the
  extension stops, or the signal or the time limit of an `Operations.run` ends it. The
  answer is the one for Escape. The question stayed open unless the call was given
  `signal: context.signal`, and the handler went on waiting. An injected `QuickInput`
  still needs the `signal`. A test that puts a double in the place of `QuickInput` finds
  a `signal` in the options of every call.
- What is chosen from a list that `toPickSeparator` groups has the type of its rows.
  One separator in the list took the `value` out of it, and a step of a wizard took no
  separator at all. A separator has a type of its own now, `PickSeparator`, which
  `one` and `many` leave out of their answers. TypeScript infers such a list as rows
  and separators, so a list that is filled later may need its type written out. An
  object written by hand to stand in for `QuickInputService` may need the new return
  types.

### Fixed

- `createVSCodeMock` has `workspace.onDidChangeWorkspaceFolders` and
  `workspace.textDocuments`. An application that was started on the mock failed with
  a `TypeError` when it listened for a change of the folders or asked for the open
  documents.
- `assertManifestMatches`, `diffManifest` and `vscode-ext-kit manifest` no longer ask
  for a `minimum` or `maximum` beside an `enum` whose values are all within it. The
  Settings editor offers those values and nothing else.

## [7.9.0] - 2026-12-24

**A schema for the file a menu passes, a check of translations, a word on the
Agents window, and three more mistakes that the check of `package.json` finds.** The
VS Code and Node.js requirements are unchanged. No export is removed or renamed and
no signature is narrowed, but some of the changes can make what passed fail. A
manifest with one of those mistakes no longer passes the check.
`ManifestMismatch.kind` gains `menu` and `activation`. `WorkspaceService` gains
`isAgentManaged`, so an object written by hand to stand in for it has to follow. A
listener that throws no longer fails the `set` that it was told of, and a test run
fails on the rejection that is left instead.

### Added

- `s.uri()` is the schema of a resource, such as the file a menu passes to a
  command. What JSON leaves of a URI is refused, since it has no `toString` of its
  own.
- `s.fallback(schema, value)` puts a value in the place of what a schema refuses.
  `s.tuple([s.fallback(s.uri(), undefined)])` takes the file that was clicked in the
  Explorer, nothing from the Command Palette, and the empty object that VS Code
  passes for the empty part of an Explorer with several folders.
- `vscode-ext-kit l10n` compares the messages in the source with their
  translations, and the keys of `package.json` with their texts. It finds what
  VS Code mentions in its log at most: a message that was reworded and lost its
  translation, a translation with other placeholders, a key without a text, a file
  that is never read. It exits 1 with the list, so CI can run it, and it needs neither
  a build nor another package. `--write` writes `bundle.l10n.json`, which translators
  start from, with the messages of `context.l10n.t` too.
- `Workspace.isAgentManaged()` says whether the extension runs in VS Code's Agents
  window, which has no status bar and no views of extensions, and whose folders are
  those of the agent session the user is looking at. It is `false` in a VS Code
  before 1.150, which does not say, and reading `vscode.workspace.isAgentManaged`
  itself throws in 1.149. The guide has what an extension declares to run there.
  `WorkspaceService` gains the member, so an object written by hand to stand in for
  it has to supply it. `createFakeWorkspace` takes `agentManaged`, and
  `host.workspace._setAgentManaged(true)` arranges it in a test host.
- The guide is in the package now, as `docs/guide.md`, so what is read under
  `node_modules` is about the version that is installed. It has new sections on
  asking in several steps, on a long list in a tree and on a page that is written in
  code.
- The README and the guide name the menus where VS Code shows nothing when a command
  fails: the context menus of the Explorer and of an editor.

### Changed

- `assertManifestMatches`, `diffManifest` and `vscode-ext-kit manifest` report
  three more mistakes in a manifest, which VS Code accepts:
  - a webview view whose entry has no `"type": "webview"`, which VS Code makes a
    tree view of
  - a command that turns away a call without arguments and is not hidden from the
    Command Palette, where it can only fail
  - a restored panel without an activation event that starts the extension for it,
    which stays empty after a reload

  A manifest that was passing can fail on these. The failure names the command,
  view or event and says what to change, and `--apply` adds the last two.
  `declaredContributions` returns the lists they are read from, `webviewViews` and
  `restoredPanels`. `ManifestMismatch.kind` gains `menu` and `activation`, so an
  exhaustive `switch` over it needs the new cases.
- A declaration that is injected in the place of its token, which plain JavaScript
  lets through, is reported as that when the module is defined, with `.token` as what
  to add. It used to be a dependency on `"undefined"` that nothing registers.
- `vscode-ext-kit` prints its usage only for a command line that it cannot run, with
  what is wrong at the end. A file that does not exist, an entry without a plan or an
  unknown command id gets a line. `--explain` names the commands that a mistyped id is
  close to, and a TypeScript entry that Node cannot load asks for the built file.

### Fixed

- A listener that throws no longer makes work that was done look as if it had
  failed. `set`, `update`, `reset` and `delete` of a stored value rejected when a
  listener of its `onDidChange` threw, though the value had been written, and a
  declared webview view failed to open when a listener of its visibility did.
- One listener that throws keeps an event from no other. This was so for the
  events of a webview and for file watchers, and now is for stored values,
  secrets, tree providers, and declared tree views and webview views.
- The error of a listener is no longer lost. A file watcher dropped it. Where no
  event of VS Code is there to log it, it is left as a rejection that nobody
  handles, which VS Code writes to its log and a test run fails on. A test that
  passed over such a listener can fail for that reason.
- A function that is subscribed twice to one of these events is called twice, as
  it is by VS Code. It was called once, and letting go of either subscription
  ended both.
- A listener that is let go of while one of these events is delivered is not called
  any more, as with the events of VS Code.
- The samples of the guide that take a file threw a `TypeError` when they were run
  from the Command Palette. They go on with the active editor now.
- On Node.js 26, `vscode-ext-kit plan` and `manifest` printed a warning of Node with
  every run, that `module.register()` is deprecated. They use what takes its place.

## [7.8.0] - 2026-12-23

**Tree views, webview views and panels that the extension goes on using once they
are open, its log as a service, and more to say about a row, a status item, a
picker and progress.** The VS Code and Node.js requirements are unchanged. No
export is removed or renamed and no signature is narrowed, but some of the changes
can make what passed fail. `ManagedWebviewPanel` gains five members, so an object
written by hand to stand in for one has to follow. `describePlan` lists
`LogChannel` among the services of the framework, so a test that expects every one
of them to be used fails until the extension uses it or the test names it. The
fake panel throws when `reveal` is called after it was closed. The `location` of a
progress run that a test reads can be an object.

### Added

- `defineTreeView` declares a tree view that the extension goes on using. Added
  with `module.treeViews.add(TaskList, { inject, provider })`, its token injects a
  `ManagedTreeView`. `reveal` goes to a row, `patch` sets the title, the
  description, the message and the badge, and `show` opens the view. `selection`
  and `visible` say what is selected and whether the view is on screen, and four
  events tell when either changes and which row was expanded or collapsed. The type
  of a row is given once, and the provider, the drop handler and `reveal` are held
  to it. A view added by its `id` works as before. The guide has a section on it,
  Using a tree view.
- `host.treeViews.views` in a test records what each view was told, and has
  `_select`, `_setVisible`, `_expand` and `_collapse` to act as the user.
- A webview panel can be used after it is open. `patch` changes the title and the
  icon of its tab, `active`, `visible` and `column` say where it is, and
  `onDidChangeViewState` tells when that changes. `openPanel` takes an `icon` and
  `preserveFocus`, and `reveal` takes `{ preserveFocus }`. A panel that VS Code
  brings back has the same members. The guide has a section on it, Using a panel.
- `defineWebviewView` declares a webview view that the extension goes on using.
  `module.webviews.addView(View, { inject, resolve })` adds it, and its token
  injects a `ManagedWebviewView`: the content that is there now, if any, as
  `current`, `patch` for the title, the description and the badge, `show`,
  `visible` and `onDidChangeVisibility`. Until now a service that wanted to send
  something to a view had to catch the content in `resolve` and keep it. A view
  described in place by its `id` works as before. The guide has a section on it,
  Using a webview view.
- The `resolve` of a webview view is handed a third parameter: `state`, what the
  content saved with `setState`, and `signal`, which aborts when that content is
  taken apart. Neither could be reached before.
- A webview view takes `enableForms`, as a panel did.
- `restorePanel` takes `options`, which replace the content options that VS Code
  saved with the panel. Those are the ones it was opened with, so a panel opened
  by an earlier version of the extension came back with what that version asked
  for, even when the installed one needs something else.
- `set` on a status bar item takes away what it is given as `null`: the background
  color of an error that is over, a tooltip, a command. `undefined` still leaves a
  field as it is, so until now a color could be changed and never removed. The
  `update` of a language status item takes `null` for `detail`, `command` and
  `accessibilityInformation` too.
- A status bar item takes a `name`, which is what it is called in the menu where
  users hide and show items. Two items of one extension had the same name there.
- The `LogChannel` service opens the extension's log in the Output panel. The
  framework creates that channel and kept it to itself, so a command that shows
  the log had to run a command of VS Code by an id put together from the names of
  the extension and the channel. In a test, `host.logChannel.shown` says when it
  was opened.
- A row of a tree takes `highlights`, the parts of its label to highlight, and
  `accessibilityInformation`, what a screen reader says for it.
- `QuickInput.text` takes `valueSelection`, the part of the initial value that is
  selected when the box opens. VS Code selects all of it by default, so typing a
  new name for a file replaced its extension too.
- The options of a picker take `keepScrollPosition`, which leaves the list where
  it is when its `items` are replaced. VS Code scrolls back to the top by
  default, so a button that takes a row out of a long list lost the place.
- `PickButtonLocation` has the places of a button of a picker, for the `location`
  of `toPickButton`: `Title`, `Inline` and `Input`. It took a bare number, or the
  enum of `vscode` in a module that needed nothing else from it.
- `context.progress` can be shown in a view, with `location: { viewId }`: a bar at
  the top of the list that is being loaded. The `location` that `host.progress.runs`
  records in a test can be such an object now, so a `switch` over all of its values
  needs the new case.
- `host.webviews.panels` in a test has the `title`, the `icon` and the place of each
  panel now, its `revealed`, and `_setViewState` to move it.
- `host.webviews.views` in a test has the `title`, the `description` and the `badge`
  of each view, and its `shown`. `_reveal` takes the state the content had saved,
  and `_setVisible` hides a view and leaves its content.

### Fixed

- The fake panel throws when `reveal` is called after it was closed, as a panel in
  VS Code does. A test could pass over code that fails for a user who has closed
  the tab.

## [7.7.0] - 2026-12-23

**A starter project to copy, answers that a test queues for a picker or an input
box, a schema for the arguments of a command, `update` for a stored value, and
errors that say what was wrong.** The VS Code and Node.js requirements are
unchanged. No export is removed or renamed and no signature is narrowed, but some
of the changes can make what passed fail. `replaceSingleton` throws for a second
token with the id of a declared one, a tree view whose provider is not a tree
fails activation, and a picker rejects when what it was given is not a list. An
`ignorePatterns` entry with `{`, `?` or `[` is now a pattern, and can ignore
files it used to let through. The error for invalid command arguments has a
longer message, and the confirmation dialog has one button less. `TypedStorage`
and `HostedServiceContext` gain a member, and the methods of
`NotificationService` an overload, so an object written by hand to stand in for
one has to follow.

### Added

- `plainText` keeps a message from turning into a link. VS Code draws
  `[label](target)` as a link in a notification, a progress notification, the
  prompt of a pick or an input, the validation message of an input and the detail
  of a language status item, and a click on one to `command:` runs that command.
  A file name, a setting of the workspace or another program's error can hold
  that form.
- `context.resources` in a hosted service owns what the service opens, as it does
  in a command handler: `context.resources.own(workspace.onDidChangeFolders(…))`.
  It is released after the service's `stop`, and also when `start` throws. What
  a background loop opened is released last, once every service has stopped and
  the loop has ended. Releasing a subscription through `context.signal` missed
  one case: a listener added after an `await` is not
  called when the signal aborted during the wait.
- `notify.info`, `warn` and `error` take `{ wait: false }`, which shows the message
  and goes on. An awaited notification answers when it is closed, so a command
  that awaits one is still running while the message sits in the notification
  center. The call returns nothing, and a failure to show the message is logged.
  Buttons with it are a type error.
- `s.tuple` is a schema for the arguments of a command, with one schema for each:
  `defineCommandContract({ id }, { args: s.tuple([s.string()]) })`. The contract
  takes its argument types from it, and what follows the last one is dropped, as
  a menu can pass more than a command declares. The guide has a section on it,
  Command arguments.
- `QuickInput.text` and `inputText` take a `title`, as the picks do.
- `TypedStorage.update` changes a stored value, starting from the one that is
  there: `await recent.update((current) => [path, ...current])`. It takes its turn
  among the writes to that key, so two changes at the same time both count, where
  a `get` followed by a `set` could lose one of them.
- `host.quickInput._respondWith` queues what the user does with the next picker or
  input box, so that a test can say it before it runs the command that asks: the
  label of a row, the text to type, a list of labels, a function over the rows,
  or `undefined` for Escape. An answer that no row fits makes the command reject,
  and the error names the rows. The guide has a section on it, Answering what a
  command asks.
- `examples/starter` is an extension to copy and start from: a small one that
  runs as it is, with its types, its tests, its bundle and F5 set up. CI runs its
  tests and its bundle against the packed package. For an extension that exists
  already, the README has a new section, Project Setup, with the four settings
  that decide whether it builds, loads and can be tested.

### Changed

- The view that `webviews.addView` passes to `resolve` and the panel that
  `webviews.restorePanel` passes to `restore` are typed as `ManagedWebview` and
  `ManagedWebviewPanel`. They were `unknown` unless the call named the type.

### Fixed

- `Notifications.confirm` no longer shows a Cancel button next to No. VS Code
  adds one to a modal in which no button closes it, and both answered `false`.
  No is now the button that Escape and the dialog's close button press.
- `diffManifest`, `assertManifestMatches` and `vscode-ext-kit manifest` read a
  `contributes.configuration` that is a list of sections. They reported every
  setting of such a manifest as missing.
- `replaceSingleton` throws when it is given a second token with the id of a
  declared one. A replacement applies to the token object, so that fake was never
  injected and the test ran against the real service.
- `ignorePatterns` of a file watcher reads `{a,b}`, `?`, `[a-c]` and `[!a-c]`,
  the rest of the syntax VS Code documents for a glob. In an entry such as
  `**/*.{log,tmp}` they were ordinary characters, so it ignored nothing. An entry
  that ends in `/**` now covers the folder itself, one written with `/` and no
  `*` matches on Windows, and an empty one no longer ignores every file.
- The Test Host's file watchers read the same syntax in `patterns`: an event for
  `src/a.tsx` reaches a watcher on `**/*.{ts,tsx}`.
- A declaration that is `undefined` is named when the module reads it: the token
  under a key of `inject` or `uses`, a contract, a handler, a definition, a
  module in the list. A bundle of files that import each other produces one, and
  it used to end in `Cannot read properties of undefined (reading 'id')`.
- The message of the error for invalid command arguments says what was wrong,
  `Invalid arguments for "sample.refresh" (args[0].force: must be a boolean).`
  It is all that the Command Palette and a keybinding show.
- A tree view whose `resolveProvider` returns something other than a tree fails
  activation with the view's id. It used to register and stay empty, and opening
  it showed `source.getChildren is not a function`.
- An `rpc.onEvent` handler that throws no longer keeps the event from the
  handlers after it, on either side of a webview. The exception is logged once
  they have run. A handler that subscribes again from inside itself is called
  once per event.
- The examples an editor shows on hover match the API. Several did not compile,
  and those of `FileWatchers` and `onDidChangeActive` tied a subscription to a
  command, which released it as soon as the command returned.
- `start`, `stop` and `run` of a hosted service are typed with the services the
  module lists in `uses` when the service has no `inject` of its own. They
  received them already.
- A picker rejects when the promise for its items resolves to something that is
  not a list, and says what it got: `QuickInput.one` and `many`, `pickOne` and
  `pickMany`, and the picks of a wizard. The picker stayed open and busy, and the
  call never settled.

## [7.6.0] - 2026-12-14

**Trace the services a command receives.** The plan can now explain a
command's dependency graph. This release also catches unsafe storage
renames and missing extension API dependencies before activation.
The VS Code and Node.js requirements are unchanged.

### Added

- `vscode-ext-kit plan <entry> --explain <command-id>` shows which services
  a command receives and follows their dependencies without activating the
  extension. New plans distinguish module `uses` from handler `inject`.

### Fixed

- Preflight rejects a storage rename that could overwrite or delete another
  declared store's value in the same scope. Changes to a caller's legacy key
  array or migration table no longer change a compiled plan.
- Preflight checks dependencies of the extension API. The plan JSON lists
  them under `exportDependencies`. Activation waits for an asynchronous API
  factory and rolls back started services on rejection.
- Concurrent activation installs one shutdown subscription. Re-entering
  startup, shutdown or asynchronous disposal shares the pending work.
  Scopes reject circular ownership, and a retained `Operations` service
  refuses new work after shutdown starts.
- Test Host singleton replacements now apply to framework services as well
  as application services.

## [7.5.1] - 2026-12-12

**A patch about documentation only.** No export is added, removed or renamed,
the API is the same, and the `engines` floors are untouched. The API reference
now opens with the calls an extension is put together from and the services it
injects, and the npm page's Homepage link leads to the documentation site. The
published code differs from `7.5.0` in its doc comments alone, which carry the
tags that place those exports, and the source maps differ only where the
longer comments move the lines.

### Changed

- **The API reference opens with "Declarations" and "Injection tokens".** The
  root entry point's page and its side navigation list `defineModule`,
  `defineExtension`, the other `define…` functions and `serviceToken` first,
  then the framework services a handler or a service names in `inject`, and
  after them the rest of the exports by kind. The `./testing` page opens with
  `createTestHost` and `createVSCodeMock` under "Entry points". The `@group`
  tags that place them are part of the published declaration files' comments.
- **`homepage` names the documentation site,**
  https://vscode-ext-kit.kkdev92.dev/, so the npm page's Homepage link leads
  to the guide and the API reference rather than to the author's site.

## [7.5.0] - 2026-12-11

**Workspace trust in `Workspace`, a `Clipboard` service, documents and editor
events and watchers in `Editors`, settings changes that say which keys they are
about, the manifest check's lists read off the plan, and numeric bounds
compared with the manifest.** The VS Code floor stays at `^1.146.0`. No export
is removed or renamed and no signature is narrowed, but some of the changes can
make what passed fail. The manifest check compares a numeric setting's
`minimum` and `maximum` with the manifest's, and `vscode-ext-kit manifest`
given `--kit` needs a copy of this package that exports
`declaredContributions`. `WorkspaceService`, `EditorService` and
`SettingsChangeEvent` gain members, so an object written by hand to stand in
for one has to supply them, and `OperationKind` gains `EditorWatcher`, so an
exhaustive `switch` over it needs the new case. `describePlan` lists
`Clipboard` among `frameworkServices`. The editor fake, the fake commands and
the `vscode` mock answer as VS Code does, so a test that passed against them may
now fail where a real window would. A settings group also hears changes that
VS Code does not attribute to its section.

### Added

- `declaredContributions(plan)` in `./testing`, for `assertManifestMatches` and
  `diffManifest`. It reads off a compiled plan what the manifest check
  compares: every command a module handles, text editor commands included;
  every settings group a module adds; and the id of every tree view and webview
  view. A test no longer lists them itself, so a command or a view added to a
  module is asked of the manifest without the test being edited — a list kept
  by hand was a second copy of the declarations, and the one that fell behind
  was the one the check trusted.

  `keybindings` and `engines` are checks a test opts in to rather than facts a
  plan holds, so spread the result and add them. The three lists can still be
  written out or added to, which is how to name something the manifest
  contributes and the plan cannot know about, such as a view created through a
  raw registration.

- `Workspace.isTrusted()` and `Workspace.onDidGrantTrust(listener)`: whether
  the user trusts the workspace, read when called, and the moment they grant
  it. An extension that supports Restricted Mode keeps running in an untrusted
  window, holds back what the workspace's files could have chosen, and does it
  once trust arrives; that had no port, so extensions read `vscode.workspace`
  for it directly, and a test of the path had to reach into a `vscode` mock.
  The subscription is owned by its caller and released when the application
  stops, like `onDidChangeFolders`. A module's `requires: { trust: true }` is
  unchanged: it is read once and refuses activation.

  In a test, `createTestHost({ plan, environment: { isTrusted: false } })`
  starts the workspace restricted and `host.workspace._grantTrust()` grants it;
  `createFakeWorkspace(folders, { trusted: false })` does the same for a unit
  test. `WorkspaceService` gains the two members, so an object written by hand
  to stand in for it has to supply them; `createFakeWorkspace` already does.

- `Clipboard`, a framework service for the system clipboard as text:
  `readText()` and `writeText(text)`. Extensions had been calling
  `vscode.env.clipboard` directly for this, which a test could only observe
  through a mock of `vscode`. `createFakeClipboard` and the test host's
  `clipboard` now hold the text: `writes` lists what the application wrote,
  `_set(text)` puts text there the way another application would, and
  `_failNext(error)` fails the next read or write. A rejection from VS Code is
  passed on to the caller.

  Like `Workspace`, it is injectable without being declared, and `describePlan`
  lists it among `frameworkServices`.

- `Editors` reads, loads and shows documents. `documents()` lists what VS Code
  has loaded and `document(uri)` finds the one at a URI; `openDocument(target)`
  loads a document without showing it, or creates an untitled one from
  `{ content, languageId }`; `show(target, options)` shows an open document, a
  URI or new text in an editor and resolves to that editor, with a selection,
  a column, `preview` and `preserveFocus`. Extensions had been reaching for
  `vscode.workspace.textDocuments`, `openTextDocument` and
  `window.showTextDocument` for these, so a command that jumped to a location
  or opened a report could only be tested through a mock of `vscode`.

  A document is an `OpenDocument`: its `uri`, `languageId`, `version`,
  `isDirty`, `isUntitled`, `isClosed` and `lineCount`, its text by span or by
  line, and the offset helpers an editor has. It is a live view, and one
  object stands for a document for as long as it stays open, so documents
  compare with `===`. `ActiveEditor.document` is the document an editor shows,
  which is how a handler tells, after an `await`, whether the editor in front
  of it still shows the document it started on.

  In a test, the fake editor holds several documents. `_open` keeps the ones
  already open, and takes `show: false` to load one without focusing it and
  `dirty` to say whether it starts unsaved. `_close` and `_text`, and the new
  `_focus`, `_edit`, `_save` and `_setLanguage`, take the URI of the document
  they mean and default to the active one, and `shown` lists what was shown
  and with which options. `EditorService` gains four members and
  `ActiveEditor` one, so an object written by hand to stand in for either has
  to supply them; `createFakeEditor` already does.

- `Editors` reports what happens to editors and documents, and
  `module.editorWatchers.add` declares a reaction to it. Extensions had been
  subscribing to `vscode.window.onDidChangeActiveTextEditor`,
  `vscode.workspace.onDidChangeTextDocument` and their neighbours themselves,
  so a preview that follows the text, or a status item that follows the focus,
  could only be tested through a mock of `vscode`, and each subscription was
  one more thing to dispose by hand.

  The service gains `onDidChangeActive`, `onDidChangeSelection`,
  `onDidOpenDocument`, `onDidChangeDocument`, `onDidSaveDocument` and
  `onDidCloseDocument`. Each reports what VS Code reports, when it reports it:
  a change of selection carries the selections and whether the keyboard, the
  mouse or a command moved them, and a change to a document carries the
  replaced spans and whether undo or redo caused it. The caller owns the
  subscription, and one still open when the application stops is released
  with it.

  `module.editorWatchers.add({ id, events, languages, debounceDelay, maxWait,
  inject, handle })` collects those events until the editor has gone quiet and
  hands them to the handler as one batch, which runs as an operation the way a
  file watcher's batch does. `events` lists the kinds to collect — `'active'`,
  `'selection'`, `'open'`, `'change'`, `'save'`, `'close'` — and types the
  batch, so a handler whose kinds are all about documents reads
  `event.document` without asking for the kind first. A batch holds each kind
  once for a document and a change of the active editor once. `languages`
  keeps a watcher to the languages it names; a change that carries no text,
  and a channel showing in the Output panel, are left out. A watcher that
  lists no events is refused where it is declared, and a repeated id is the
  preflight problem `EDITOR_WATCHER_DUPLICATE`.

  `describePlan` lists the watchers under `editorWatchers`, and
  `vscode-ext-kit plan` prints and draws them. `OperationKind` gains
  `EditorWatcher`, `'editor-watcher'`, so an exhaustive `switch` over an
  operation's `kind` needs the new case.

  In a test, the fake editor fires the events in the order VS Code does:
  `_open`, `_edit`, `_save`, `_setLanguage`, `_focus` and `_close` each report
  what the same act reports in a window, the new `_select` moves the
  selections the way a user would, and `_edit` takes `reason` for an undo or a
  redo. The `vscode` mock gains `TextEditorSelectionChangeKind`,
  `TextDocumentChangeReason`, `workspace.onDidOpenTextDocument` and
  `workspace.onDidCloseTextDocument`. `EditorService` gains the six members,
  so an object written by hand to stand in for it has to supply them;
  `createFakeEditor` already does.

- A settings change says which keys it is about. The event `onDidChange` hands
  over gains `affectsKey(key, scope?)`, beside `affects(scope?)` for the group.
  Without a scope it answers for the key wherever it was written, so a
  listener for a `resource`-scoped or language-overridable setting hears a
  value set for one folder or one language. `watch` without a scope does not
  follow those, because what it reads does not move. With a scope the answer
  is yes only where what the key reads moved. Extensions had been asking
  `vscode.workspace.onDidChangeConfiguration` for this directly.

  A change that names none of the group's keys counts for every key. VS Code
  reports a group written in a settings file as one object that way, and
  reads the keys out of it. `SettingsChangeEvent` gains the member, so an
  object written by hand to stand in for one has to supply it.

- `SettingSpec.minimum` and `SettingSpec.maximum`: `setting.number` and
  `setting.integer` now state the bounds they enforce, and `setting.nullable`
  keeps the ones its inner spec states. Each is present only when it was given,
  so a spec without bounds has the members it had.

### Changed

- `assertManifestMatches`, `diffManifest` and `vscode-ext-kit manifest` compare
  a numeric setting's `minimum` and `maximum` with the manifest's. A bound
  `src` declares has to be stated in `contributes.configuration` with the same
  value; without it the Settings editor accepts a value the extension then
  rejects — a lenient group falls back to the default and a strict one fails —
  with nothing in the editor to say the value was out of range. The comparison
  runs one way, as it does for `enum`: a bound only the manifest states is left
  alone. The JSON printed for a missing setting, and what `--apply` writes,
  carries the bounds.

  A manifest that was passing can fail on this, wherever a declared bound was
  never copied across. The failure names the setting and the value to add.

- `vscode-ext-kit manifest` reads what the plan declares through
  `declaredContributions`, so the command line and a test compare the same
  lists. Its output is unchanged. `--kit` now has to name a copy of this
  package that exports it: with an older copy the command exits 2 and says so,
  where it used to run. `vscode-ext-kit plan` accepts the copies it always did.

### Fixed

- A settings group hears a change that VS Code does not attribute to its
  section. When one change lists a key of another section ahead of the group's
  keys, and that section's name is the group's with more characters on the end
  (`sampleExtra.flag` ahead of `sample.limit`), VS Code 1.150.0 answers no when
  asked whether the change affects `sample`, and yes when asked about
  `sample.limit`. The group asked about the section alone, so `read()` went on
  returning the value from before the change, and `onDidChange` and `watch`
  listeners were not called. It now asks about each key it declares as well.
  Several keys change at once when a settings file is saved with more than one
  edit.
- `ActiveEditor.languageId` reads the document's language when asked. An
  editor a handler kept while the language of its document was changed went on
  reporting the old one.
- Testing: the fake editor treats a batch of edits as VS Code does. A batch
  whose ranges overlap is rejected with `Overlapping ranges are not allowed!`
  and none of it is applied; it was applied, so a command that built such a
  batch passed its test and failed in a window. Edits that meet at one position
  land in the order they were given, and an insert at the start of a replaced
  span lands before the replacement: two inserts at one position came out
  reversed, and an insert listed before a replacement starting at the same
  position was overwritten by it.
- Testing: a command registration in the fake commands and in the `vscode` mock
  unregisters once, as a `vscode.Disposable` does. Disposed a second time after
  the id had been registered again, it removed the later registration. The
  fake's `registeredIds` lists a command that was registered again once; it
  listed it twice.
- Testing: the `vscode` mock reports the VS Code floor of this package as
  `vscode.version`. It reported `1.125.0`, older than any editor an extension
  built on this package can be installed on, so code that branched on the
  version took, on the mock, a path no such editor takes.

## [7.4.0] - 2026-12-03

**Fixes across the VS Code adapters, quick input, settings, timers, file
watchers, validation and localization, and test fakes that answer as VS Code
does.** No export is removed or renamed and no signature is narrowed. Some of
the fixes change what a caller can observe: a file watcher batch reports the
net effect per file, a single-select picker stays open on an Enter that
selected nothing, a multiple picker opens with its `picked` items ticked,
`SimpleTreeDataProvider` refuses an id that is already in use, `settings.watch`
stays quiet for another key, `l10n.is` compares whole subtags, and a webview
request with a negative or `NaN` `timeoutMs` rejects. The quick pick port's
`selectedItems` is now assigned, which a hand-written implementation of the
port has to accept. The storage, webview, settings and editor fakes are
stricter, so a test that passed against them may now fail where a real window
would.

### Changed

- A file watcher batch carries the net effect of what happened to each file
  inside the window, where it used to carry the file's latest event. A file
  created and then changed arrives as `create`; it arrived as `change`, so a
  listener that picks up new files on `create` never heard of it. A file
  created and then deleted is not reported. A file deleted and then created
  arrives as `change`, or not at all when `events` leaves `change` out. Any
  other sequence is still its latest event. This is the rule VS Code's own
  watcher applies when it merges events.

### Fixed

- A markdown tooltip is rendered as markdown. A tree row's tooltip was reduced
  to its text, so the hover showed the markup characters as written, and a
  status bar item given the plain `{ value }` form showed an empty tooltip.
  Both adapters now hand VS Code a `MarkdownString`; one built by the extension
  goes through untouched, with its own settings.
- A text editor command whose handler rejects no longer leaves an unhandled
  rejection in the extension host. VS Code ignores what a text editor callback
  returns, so nothing observed the promise. The failed operation is logged as
  before.
- A panel's `onDidChangeVisibility` fires only when the panel is shown or
  hidden. It also fired, with the same value, each time focus moved to or from
  the panel or the panel changed column.
- The RPC channel of a webview panel restored after a window reload is closed
  when the user closes the tab, and when the application stops with the panel
  still open. It was left open: a request in flight stayed pending for good,
  and a running handler was never told to stop.
- `pickOne` and a single-select wizard step stay open when Enter is pressed
  with no item active (the filter matched nothing, or the list is still
  loading), as VS Code's own picker does. They used to close: `pickOne`
  resolved `undefined` as if cancelled, and the wizard reported a cancellation
  and dropped the steps already answered.
- `SimpleTreeDataProvider` keeps the `children` of a stored item in step with
  the tree. The item `findItem` returns carried the children it was first
  given, so a node moved by removing it and adding it back came back with
  those, not with the ones it had. `addItem` and `setChildren` now return
  `false`, changing nothing, when an id they are given is in use elsewhere in
  the tree or appears twice among the items; before, the new row took over the
  index entry of the first.
- A template placeholder named after a property every object inherits, such as
  `{{constructor}}`, is left in place like any other unknown name.
  `setHtmlFromTemplate` rejected with a `TypeError` on it.
- A webview request whose host handler returns a value that cannot be
  serialised is answered with an error. The response was dropped, which left
  the request pending until its timeout, or for good without one.
- `settings.watch` stays quiet for a change to another key. The first change in
  the section after registration was delivered whichever key it named, and an
  array setting was delivered on every change in the section, because two reads
  of the same array are never the same object. The first change is now
  delivered unless the event names another key of the section and not the
  watched one, and values are compared by their contents.
- `retry` rejects with the abort reason when its signal aborts during an
  attempt. On the last attempt it rejected with `RetryExhaustedError` instead,
  and on earlier ones it still asked `retryIf` and called `onRetry` about a
  retry that was not going to happen.
- A duration longer than a platform timer honours is waited out instead of
  expiring after 1 ms. A timer holds its delay in a 32-bit signed integer
  (2^31 - 1 ms, about 24.8 days); past that, and for `Infinity`, it fires almost
  at once. `withTimeout`, an operation's `timeoutMs`, the wait between `retry`
  attempts, a hosted service's `context.delay`, the shutdown budget, and the
  status bar's `flash` and status message durations now take `Infinity` as "no
  limit" and wait a longer delay out in full.
- A webview request's `timeoutMs` accepts a fraction of a millisecond (rounded
  up), `Infinity` (no timeout) and a value past the same limit (waits the
  limit). `request` threw for the first two and timed out after 1 ms for the
  third. A negative number or `NaN` now rejects the request with a `RangeError`
  rather than throwing out of a method that returns a promise.
- Disposing a file watcher releases every native watcher even when one of them
  fails to dispose, and reports the failure after the rest are released. The
  first failure used to leave the ones after it registered.
- A hosted service's background `run` that has returned is no longer counted as
  background work by `inspect()` and the shutdown diagnostics.
- Writing a secret whose validated value has no JSON form (`undefined`, a
  function) fails with `SECRET_UNSERIALIZABLE`. It used to store something that
  every later read rejected as malformed.
- `l10n.plural` leaves a placeholder alone when its name is one every object
  inherits (`{constructor}`, `{toString}`) and no value was passed for it. It
  printed the source of the inherited function.
- `l10n.is` compares whole subtags and ignores case. `is('fi')` no longer holds
  for `fil`, and `is('zh-CN')` holds for the `zh-cn` that VS Code reports as its
  display language. It was a case-sensitive prefix check on the raw string.
- A `g` or `y` flag on the pattern of `s.string`, or of a `setting.stringArray`
  item, no longer makes the answer depend on the value validated before. The
  same string could pass and then fail.
- `s.object` reads a declared key from the input's own properties only. For a
  key named like an inherited member (`constructor`, `toString`) that the input
  lacks, it validated the inherited function instead of treating the key as
  absent.
- `vscode-ext-kit manifest` reports a `package.json` that is not valid JSON as a
  usage error naming the file. It said the plan could not be loaded and printed
  a stack trace.
- `pickMany` and a wizard step with `canPickMany` open with the items marked
  `picked` ticked. Every row started unticked: VS Code reads the flag only in
  its one-call picker, and these build theirs piece by piece. The quick pick
  port's `selectedItems` is assigned for this, after `items`. The test fake
  takes the assignment, and its `_accept()` without a selection accepts what is
  ticked.
- Testing: the fake and the mock `Memento` keep an object as its JSON round
  trip, as VS Code does on `update`. They kept the object itself, so a later
  change to it changed the store, and a `Date`, a `Set` or an `undefined`
  member read back intact where a real window returns what JSON keeps.
- Testing: the fake webviews answer for a closed panel and a hidden view as VS
  Code's disposed webview does: `postMessage` resolves `false` and records
  nothing, `setHtml` throws `Webview is disposed`, and nothing is delivered
  from the content. A host that kept posting after the close passed. A
  serializer's `_restore` returns the panel it restored even when the restorer
  opens another.
- Testing: the fake settings keep one value for a tier that has no resource or
  language of its own. A write made through a scope left the earlier value
  beside the new one: `inspect` returned the stale one and a removal left one
  behind. Object values now merge across tiers key by key at every depth and
  from the last tier that is not an object, as VS Code merges configuration;
  they merged one level deep, and only when every tier held an object.
- Testing: the fake editor reads a URI written in full
  (`file:///work/notes.md`) and writes a URI back as VS Code does, `//` only
  before an authority or for `file`. The full form gave a path of
  `///work/notes.md`, and `untitled:Untitled-1` read back as
  `untitled://Untitled-1`.

## [7.3.0] - 2026-12-03

**The VS Code floor moves to `^1.146.0`, and the mock covers the Timeline
provider API.** `engines.vscode` rises from `^1.138.0` in step with
`@types/vscode`, to the declarations that added timeline providers, the one
addition to the stable API since the previous floor. Nothing was removed or
narrowed.

### Changed

- `engines.vscode` raised from `^1.138.0` to `^1.146.0`, in step with
  `@types/vscode` moving to `~1.146.0`. The mock's types name the timeline
  provider declarations, which VS Code's stable API gained in 1.145 and older
  `@types/vscode` lack. An extension built on this package inherits the floor:
  when you take this release, raise your `engines.vscode` and `@types/vscode`
  to at least `^1.146.0`. Passing `engines: true` to `assertManifestMatches`
  fails until the manifest has been raised.

### Added

- The VS Code mock has `workspace.registerTimelineProvider`,
  `workspace.registerWorkspaceTimelineProvider`, `TimelineItem` and
  `TimelineTriggerKind`. This package has no declaration for a timeline
  provider, so an extension registers one through `module.raw.register`, and
  an application that does now starts in a test that replaces `vscode` with
  the mock. The registrations hand back a disposable and request no timeline;
  a test takes the provider from the recorded call and asks it itself.

## [7.2.0] - 2026-12-01

**Fixes to undo steps, the cursor, storage, views and webviews, and the options
they needed.** `editStages` closes its Undo step in VS Code, the cursor helpers
act at the active end of the selection, a storage migration cannot undo a newer
write, a tree view's provider is disposed once, and a webview reply stays with
the page that asked for it. A tree view's `options` can be a function of the
injected services, `HostEnvironment.runtime` says where the extension runs, and
`ActiveTextEditor.cursor` lets an adapter report the cursor. Nothing was removed
or narrowed. The VS Code floor is unchanged at `^1.138.0`.

### Added

- A tree view declaration's `options` can be a function. The host calls it
  once per activation with the same injected services as `resolveProvider`, so
  options such as a drag-and-drop controller can come from a service.
- `HostEnvironment.runtime`, `'node'` or `'webworker'`: where the extension
  runs, as distinct from `uiKind`, which describes the workbench. The VS Code
  environment fills it in. An environment that leaves it out is judged by
  `uiKind`, as before.
- `ActiveTextEditor.cursor`, the active end of the primary selection. An
  adapter that leaves it out gets the previous behaviour, the start of the
  selection.
- The VS Code mock has `workspace.findFiles`, which finds no files unless a
  test supplies them, and `MarkdownString.appendCodeblock`.

### Fixed

- `editStages` closes its Undo step when the last stage has nothing to do, a
  stage throws, or the editor refuses an edit. The closing boundary was an
  empty edit, and VS Code discards an empty edit together with its undo flags,
  so the user's next change joined the step and a single Undo took back both.
  A stage that throws used to leave the step open in any host.
- `insertAtCursor`, `currentLine` and `selectWord` act at the active end of the
  primary selection. With a selection made left to right they acted at its
  start, away from the cursor.
- `lineCount` on an active editor counts the lines as they are now, including
  edits made by earlier stages, not as they were when the editor was read.
- Reading typed storage no longer writes a migrated value back while a write
  is pending. The write-back could overwrite the newer value or bring back a
  deleted one.
- Dismissing an earlier status-bar flash no longer hides a later flash that
  shows the same text.
- A tree view's provider is disposed once. A provider that the service
  container owns was disposed twice, and one created for the view was not
  disposed at all when the native view failed to register.
- A webview request whose message cannot be posted returns a rejected promise,
  like any other failed request, instead of throwing from `request()` and
  leaving its entry pending. Request IDs are unique to each page, so a page
  loaded into a panel that survived a reload no longer receives replies meant
  for the page before it.
- Runtime preflight judges a module by where the extension runs. A
  `workspace-node` module was refused in a Codespace opened in a browser, where
  the extension host is Node, and let through in a web worker extension host
  on desktop, where it cannot load.
- Mermaid and Graphviz output from `vscode-ext-kit plan` draws one node per
  declaration. Service tokens with the same name had shared a node; Mermaid
  also merged names that differ only in punctuation, and Graphviz merged a
  command or view with a service of the same name. Services provided by
  settings, storage, secret and status declarations are drawn in their module
  with their own dependencies.
- `vscode-ext-kit --help` says that `plan --check` prints a summary when the
  plan passes, as it does. It said the command printed nothing.

## [7.1.0] - 2026-10-03

**Checks and services extensions were writing by hand, and two fixes.**
`engines.vscode` can now be held to this package's floor, a log-level setting
has `filterLogger`, a folder setting has `checkRelativePath`, and the open
workspace folders are a `Workspace` service. The command-line tool reads
bundles that touch `vscode` while a module is being defined, and hosted
services stop when activation ends early. Nothing was removed or narrowed; one
returned union gains a member, noted below. The VS Code floor is unchanged at
`^1.138.0`.

### Added

- `DeclaredContributions.engines` for `assertManifestMatches` and
  `diffManifest`. Passing `true` checks that the manifest's `engines.vscode`
  admits no VS Code older than the oldest this package runs on, reading the
  range the way VS Code does: `^`, `>=` or a bare version, with `x` allowed in
  any part. A value VS Code would refuse to load fails it too — a missing one,
  `*`, or a range in a form VS Code does not read, such as one starting with
  `~`.

  Nothing else compares the two. npm reads only the `node` and `npm` engines of
  a dependency, and `vsce` compares an extension's `engines.vscode` with its own
  `@types/vscode` and nothing more. Now that a raise of the floor ships in a
  minor release, an extension can take that release while keeping the older
  range, and install on a VS Code that lacks what this package calls; with this
  set, that is a failing test instead.

  Omitting the field checks no engines, which is what every existing caller
  does, so this changes nothing for them. `vscode-ext-kit manifest` does not
  make this check. `ManifestMismatch['kind']` gains `'engine'`; a caller that
  switches exhaustively over it will need the new case.

- `filterLogger(logger, threshold)` and the `LogThreshold` type, for an
  extension's own log-level setting. The logger it returns passes on only the
  entries at `threshold` or above, and none for `'silent'`; children from
  `withFields` keep the threshold. VS Code filters a log channel by the level
  the user picks and gives an extension no way to change it, so such a setting
  can only make the log quieter, and extensions had been writing this wrapper
  themselves.

  `threshold` may be a function, read on every entry, so a logger made once —
  by a service when it is constructed — follows the setting as it changes. A
  threshold that throws, or that is not one of the six levels, lets every entry
  through rather than hiding the log or failing the work that logged.

- `checkRelativePath(value)` and the `RelativePathProblem` type, for a setting
  that names a folder inside the workspace. It returns `'empty'`, `'absolute'`
  or `'parent'` when the value would not stay inside the folder it is resolved
  against, and `undefined` when it would. The text is judged the same way on
  every platform, because Settings Sync carries one value to all of them: `\`
  is a separator as well as `/`, a drive letter is absolute even without a
  separator after it (`C:images` is relative to that drive, not to the folder),
  and only a segment that is exactly `..` climbs out. Extensions had each
  written this check, and had decided those cases differently.

- `Workspace`, a framework service for the open workspace folders:
  `folders()`, read when called; `folderOf(uri)`, the folder a resource is in;
  `relativePath(uri)`, its path as the Explorer shows it, relative to its folder
  and starting with the folder's name when more than one is open; and
  `onDidChangeFolders`. Which folder a resource belongs to is VS Code's answer
  — the innermost when folders nest, with letter case compared the way the
  resource's file system compares it — so a multi-root or remote workspace is
  not a special case. A subscription still open when the application stops is
  released with it. Extensions had been reaching for `vscode.workspace`
  directly for this, which no test could arrange; `createFakeWorkspace` and the
  test host's `workspace` now can, starting with one folder at `/workspace`. The
  service has the fake's shape, so a feature that takes it can be unit-tested
  with the fake alone.

  Like `FileWatchers`, it is injectable without being declared, and
  `describePlan` lists it among `frameworkServices`.

### Changed

- **How the VS Code floor moves.** It now rises when this package starts using
  an API that older versions lack, rather than whenever new `@types/vscode` are
  published, and such a raise ships in a minor release whose entry opens with
  it; Platform Requirements in the README says what an extension does then. The
  preamble above now says what a major release is. The floor itself is
  unchanged at `^1.138.0`.

### Fixed

- **`vscode-ext-kit plan` and `vscode-ext-kit manifest` can read a bundled
  extension that touches `vscode` while its module is being defined.** One that
  read a value such as `vscode.ViewColumn.Active` outside `activate` stopped the
  command with `TypeError: Cannot read properties of undefined` and exit code 2.
  A bundler compiles `import * as vscode` into a copy of the module's own
  properties, and the stand-in the command loads in place of `vscode` had none
  to copy. It now also answers through its prototype, which is where that copy
  looks up anything it lacks. An unbundled ES module entry that reads a member
  at module scope still fails: Node takes the named exports of the stand-in from
  its source, and there are none to take.

- **Hosted services that had started are stopped when activation ends early.**
  A stop requested while hosted services were starting — `deactivate` during a
  slow activation — left the ones already started running: their `stop` never
  ran, and the services after them started anyway, on a signal that had
  already aborted, so nothing they tied to it was ever released. An `exports`
  factory that threw did the same to every hosted service and left their
  background loops waiting on a signal that could no longer abort. Both now end
  activation the way a failing `start` always did: no further service starts,
  the started ones stop in reverse order, and their background loops are told
  to end.

## [7.0.0] - 2026-09-18

**A major for one reason: the VS Code floor.** `engines.vscode` moves from
`^1.137.0` to `^1.138.0`, which every extension built on this package inherits —
that is the whole of the breaking change. The API is byte-for-byte what `6.1.0`
exposed: no export was added, removed or altered, and no behaviour changed.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.137.0` to `^1.138.0`, in step
  with `@types/vscode` moving to `~1.138.0`. The two have to move together —
  `vsce` refuses to package an extension whose `@types/vscode` outruns its
  `engines.vscode`, and raising only the types would let code compile against an
  API the declared floor does not have. Extensions built on this package inherit
  the floor and must declare at least `^1.138.0` themselves.

  The contract lanes were run against the real hosts at this floor: the
  Extension Host and web fixtures both report VS Code `1.138.0`.

## [6.1.0] - 2026-09-16

### Added

- `DeclaredContributions.keybindings` for `assertManifestMatches` and
  `diffManifest`. Passing it checks that every entry in
  `contributes.keybindings` binds a command the extension declares; its `allow`
  list names the built-in command ids it may bind as well, which putting a key
  on a built-in is a supported use of the contribution point.

  VS Code validates the shape of a keybinding entry and not its command. One
  naming an id nothing registers is accepted, given a weight, and does nothing
  when the key is pressed — so renaming a command and missing the manifest
  leaves a shortcut that fails in silence, with no warning anywhere. Both
  extensions this package was trialled against contribute keybindings and had
  each written a check of their own: one that every bound command is a declared
  one, which is the comparison this now makes, and one pinning the order of two
  entries, which this deliberately does not.

  Of a keybinding it reads the command id and nothing else. The key, `when` and
  `args` stay the manifest's, and so does the order of the entries — which is
  what decides the winner when several share a key, so an extension that leans
  on that order still needs an assertion of its own.

  Omitting the field checks no keybindings, which is what every existing caller
  does, so this changes nothing for them. `ManifestMismatch['kind']` gains
  `'keybinding'`; a caller that switches exhaustively over it will need the new
  case.

## [6.0.0] - 2026-09-14

**A major for one reason: the VS Code floor.** `engines.vscode` moves from
`^1.136.0` to `^1.137.0`, which every extension built on this package inherits —
that is the whole of the breaking change. The API is byte-for-byte what `5.0.0`
exposed: no export was added, removed or altered, and no behaviour changed.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.136.0` to `^1.137.0`, in step
  with `@types/vscode` moving to `~1.137.0`. The two have to move together —
  `vsce` refuses to package an extension whose `@types/vscode` outruns its
  `engines.vscode`, and raising only the types would let code compile against an
  API the declared floor does not have. Extensions built on this package inherit
  the floor and must declare at least `^1.137.0` themselves.

  The contract lanes were run against the real hosts at this floor: the
  Extension Host and web fixtures both report VS Code `1.137.0`.

## [5.0.0] - 2026-09-07

**A major for one reason: the VS Code floor.** `engines.vscode` moves from
`^1.134.0` to `^1.136.0`, which every extension built on this package inherits —
that is the whole of the breaking change. The API is byte-for-byte what `4.1.1`
exposed: no export was added, removed or altered, and no behaviour changed.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.134.0` to `^1.136.0`, in step
  with `@types/vscode` moving to `~1.136.0`. The two have to move together —
  `vsce` refuses to package an extension whose `@types/vscode` outruns its
  `engines.vscode`, and raising only the types would let code compile against an
  API the declared floor does not have. Extensions built on this package inherit
  the floor and must declare at least `^1.136.0` themselves.

  The contract lanes were run against the real hosts at this floor: the
  Extension Host and web fixtures both report VS Code `1.136.1`.

### Added

- **The documentation is published at <https://vscode-ext-kit.kkdev92.dev/>.**
  The API reference, the guide and the migration guide are rendered as one set
  from the version that is `latest` on npm, so the site and the package never
  disagree about what an export looks like. Nothing about the package changed;
  the same set has always been buildable from the repository with
  `npm run docs:api`.

## [4.1.1] - 2026-09-02

**A patch about documentation only.** The published code is byte-for-byte what
`4.1.0` exposed: no source file changed, the API is the same, and the `engines`
floors are untouched. What changed is that four links in the documents no longer
lead nowhere, and that the documents are now rendered as one set — the guide, the
migration guide, the changelog, the contributing guide and the security policy
alongside the API reference, with the README as the front page — so the links
between them are checked whenever the reference is built.

### Fixed

- **Four documentation links that led nowhere.** The README's own table of
  contents pointed at an anchor that did not match its heading, and three
  cross-references between the guide, the migration guide and the reference
  resolved only when the files were read on GitHub. All four now work wherever
  the documents are read.

## [4.1.0] - 2026-08-30

**A minor about seeing what the framework already knows.** Everything here is
additive: the API `4.0.1` exposed is unchanged, the VS Code floor stays at
`^1.134.0`, and the one behaviour change — `defineExtension` refusing a second
activation after `deactivate` — is visible only to a test that activated one
result twice. The theme is introspection and tooling: a compiled plan as JSON,
a preflight failure as data, a shutdown timeout that names what held it, a
command-line tool that reads a built extension's plan and checks its manifest,
an API reference generated from the JSDoc, and a step-by-step migration guide
from 2.x. Each piece was run against a real extension before it landed, and two
of the entries below exist because that turned up something the framework could
not yet say.

### Added

- **`describePlan(plan)` turns a compiled plan into JSON.** The framework
  already knows exactly what an extension registers — that is what compiling
  declarations before running them is for — but an `ApplicationPlan` holds
  factories, handlers and token objects, so the answer was locked inside it.
  The description carries module ids, service tokens and the edges between
  them, command ids and titles, settings keys and defaults, watcher globs and
  view ids, and nothing callable.

  It is deterministic and in declaration order, so the output is worth
  committing: a diff means a declaration changed. That is the review question
  `git diff` on a large module rarely answers directly, and it is the same
  document a manifest cross-check or a dependency diagram wants.

- **A shutdown that runs out of budget now says what was holding it.** The
  `application.shutdownTimeout` diagnostic carried a phase name and nothing
  else, which left the only question that matters unanswered: which hosted
  service, which operation, which scope. Its `details` now carry the phase, the
  budget, how long it waited, the hosted service inside its own `stop`, the
  services still up, the operations that never settled and the resource scope
  tree — ids, names and counts, never an argument or a payload.

- **`createTestHost().inspect()` says what a failed leak assertion could not.**
  `leaks()` reports three counts; when one is not zero the next question is
  which module or operation still holds something, and there was no way to ask.
  `inspect()` answers it: the scope trees, the hosted services still up, the
  operations that never settled.

  `leaks()` itself is deliberately unchanged. Adding the fields there was the
  obvious move and it broke the first extension it was tried on: the guide
  tells you to assert on the whole object, `toEqual` sees a new field, and the
  test fails for a reason that has nothing to do with the extension. A separate
  method costs one call and breaks nobody.

- **`RegistrationScope` and `ResourceScope` gained `inspect()`**, returning a
  `ScopeInspection` — name, entry count, attached children. This is what both
  of the above are built on, and it is safe to call at any point, including
  during disposal.

- **`onDiagnostic` is documented.** It has been part of `defineExtension` since
  3.0.0 and appeared in no guide; the guide now has a Diagnostics section
  listing the events and what they are useful for.

- **A preflight failure now reports what it found as data.** `PreflightError`
  carried its findings as a list of sentences; `problems` carries them as
  `{ code, message, subject, moduleId, path }` — `COMMAND_HANDLER_CONFLICT`,
  `SERVICE_CAPTIVE_DEPENDENCY`, `TRUST_REQUIRED` and the rest — so a test, a
  CI step or an editor integration can branch on what went wrong instead of
  matching prose. The service-graph validator and runtime preflight had these
  codes all along and were dropping them at the throw. The sentence list stays
  as `issues`, unchanged, and the error's message is the same text as before.
  `PreflightError` is exported from the root, so the error can be recognised
  with `instanceof` rather than by its name.

- **A command-line tool: `vscode-ext-kit plan`.** It reads the plan an
  extension compiles at import time and prints it — as the JSON `describePlan`
  returns, as a Mermaid or Graphviz graph of modules, services and the edges
  between them, or, with `--check`, as an exit code and the list of problems
  preflight found. The entry module is evaluated with a stand-in for `vscode`,
  which only exists inside an extension host; that works because nothing in
  this package touches VS Code before `activate`, and it holds an extension's
  module-scope code to the rule the framework already asks of it. The tool
  lives in `bin/` and is exercised by `verify:package` against the installed
  tarball, not just the repository's own layout.

- **`diffManifest` returns what `assertManifestMatches` used to only throw.**
  The assertion compared `package.json` with the declarations in `src` and
  reported every disagreement as a sentence in one error. The comparison is now
  its own function, returning each disagreement as data — which contribution
  point, which side is missing it or whether both have it and disagree, the id
  it concerns, and the JSON that would settle it when the fix is mechanical.
  The assertion is unchanged and built on top of it.

- **`vscode-ext-kit manifest`: the manifest check, from the command line.**
  It compares the plan an extension compiles with its `package.json` — the
  comparison `assertManifestMatches` makes in a test — and reports every
  disagreement, as text or JSON, with exit code 1 when there is one. `--apply`
  adds what the manifest is missing and the source can supply: commands and
  settings, complete in everything mechanical and with placeholder titles and
  descriptions a person has to replace. What a person has to decide is
  reported and left alone: a view needs a container the declaration does not
  name, a drifted default has two candidates, and an entry only the manifest
  has may be there on purpose.

- **`defineSettings({ contributed: false })`, for a section the extension only
  reads.** `editor.tabSize` belongs to VS Code. An extension that declares it,
  to read it through the same typed accessor as its own settings, was
  indistinguishable from one that owns it — so the manifest check asked
  `package.json` for it. The declaration now says which it is: `describePlan`
  carries the answer as `contributed`, and `diffManifest`,
  `assertManifestMatches` and the command line leave a section that is not
  contributed out of the comparison.

- **An API reference, generated from the JSDoc.** `npm run docs:api` renders
  every public entry point with TypeDoc, and CI runs it with warnings as
  errors. Setting that up found what the warnings exist to find: types that
  public signatures name — the port a tree provider returns, the surface a fake
  hands back, the options `setting.boolean` takes, the reason on a cancelled
  operation — which the package never exported, so a consumer could receive one
  and not be able to write its type. They are exported now, from the entry
  whose signatures name them. `{@link}` tags that pointed at internal symbols
  became plain code. `ApplicationPlan`'s members are marked internal: the plan
  is a handle for `createTestHost` and `describePlan`, and `describePlan` is
  its readable form. The reference is not hosted yet; the output is under
  `docs/api/`, ignored by git.

- **A migration guide from 2.x.** `docs/migration-from-2x.md` gives the order to
  do the work in: inventory the existing `activate`, classify what it registers,
  move all of it into one module as raw registrations first — so the host owns
  activation and cleanup from the first commit — then turn each entry into the
  declaration it is: hosted services for initialisation and loops, owned scopes
  for subscriptions, settings and storage declarations, the escape hatch for
  what has no model. It finishes with the Test Host, the manifest check and an
  Extension Host lane, and its two code samples compile and are checked against
  the page like every other sample.

### Changed

- **`defineExtension` is single-use, like the extension host it serves.** A
  second `activate` while the first is starting or running now joins that
  start and resolves to the same value; after `deactivate`, or after a start
  that failed, it rejects with a `FrameworkError` of kind `activation` (code
  `EXTENSION_NOT_RESTARTABLE`) instead of quietly building a second application
  and a second log channel. VS Code activates an extension once per session,
  so nothing changes in the editor; the change shows up only in a test that
  activates one `defineExtension` result twice — build one per test, or run
  the plan through `createTestHost`, which is what it is for.

## [4.0.1] - 2026-08-29

**A patch to the tree-view adapter, plus four corrections to what the project
says about itself.** The public API is unchanged — the emitted `.d.ts` files
differ from `4.0.0` in comments only. The one behaviour change is that a
custom `TreeDataSource`'s `dispose()` now runs once instead of twice; the
shipped providers never noticed the difference.

### Fixed

- **The tree-view adapter now releases the change-event bridge it builds, and
  no longer disposes the provider.** To serve `onDidChangeTreeData` in the
  shape VS Code reads, the adapter subscribes to the source and fires a
  `vscode.EventEmitter`; in 4.0.0 it kept neither the subscription nor the
  emitter, so disposing the view released the native view and left both
  behind. It also called the source's `dispose()` — while the module scope
  already owned the provider, as the port and `TreeViewCollection` both said —
  so every module-declared provider was disposed twice. The shipped
  `BaseTreeDataProvider` clears its listeners and is idempotent, which is why
  nothing noticed; a custom source need not be either. The registration now
  releases exactly what the adapter created (view, checkbox listener,
  subscription, emitter), once, and leaves the source to its owner. The adapter
  suite pins each of those, the application suite pins "one provider disposal,
  after the view", and the desktop fixture measures the subscription against a
  real host: it reported `taken 1, released 0` on the 4.0.0 adapter.

- **`createSecretAccessor`'s JSDoc said writes were not validated. They are**,
  and the suite has pinned it (`failed validation on write`); the comment and
  the code have disagreed since both arrived in 3.0.0. The interface comments
  now say what the code does: validation in both directions, and nothing the
  schema produced in any report.

- **Two comments claimed `ResourceScope.own` does not await an asynchronous
  `dispose`.** It does — that is the whole reason it is separate from
  `RegistrationScope`, which is the one that rejects a thenable.
  `descriptors.ts` and `thenable.ts` now agree with `resource-scope.ts`.

- **The 4.0.0 entry below claims `verify:package` asserts zero runtime
  dependencies. It did not.** The package had none — `dependencies` is simply
  absent — but nothing checked, so the sentence was true by luck rather than
  by test. The script now asserts it twice: on the manifest about to be packed
  and on the copy the throwaway consumer installs.

- CONTRIBUTING listed three `foundation -> capabilities` aggregation points;
  the import-graph test allows four, the fourth being a type-only import from
  `operations/context.ts`. The document now matches the test.

## [4.0.0] - 2026-08-29

**A floor raise, essentially.** The public API is what `3.0.0` exposed — no
additions, no removals, no signature changes — and the one implementation change
below is behaviour-preserving. The major is here because `engines.vscode` moved,
which cascades to every extension built on this package, and that is what a
major is for. The previous floor raise shipped the same way, as `2.0.0`.

If your extension already declares `^1.134.0` or later, upgrading is a version
number and nothing more. If it does not, raise it in the same commit — `vsce`
will refuse to package otherwise, which is the whole subject of this release.
`^3.x` pins keep resolving to `3.0.0`, which stays supported.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.125.0` to `^1.134.0`, in step
  with `@types/vscode` moving to `~1.134.0`. Extensions built on this package
  inherit the floor and must declare at least `^1.134.0` themselves.

  The two versions move together on purpose. `vsce` refuses to package an
  extension whose `@types/vscode` is newer than its `engines.vscode`
  (`validateVSCodeTypesCompatibility`, compared on major and minor only), and
  the reason behind that check applies here even though this package is a
  library and never meets `vsce`: types above the floor let code compile
  against an API the declared minimum does not have. Raising only the types is
  what a grouped dependency update proposes by default, and it is why this
  entry exists rather than a lockfile-only bump.

  DefinitelyTyped had been lagging the stable channel badly — `1.125.0` was the
  newest type package for months against a stable line already past 1.131. It
  has since caught up to `1.134.0`, one release behind the current 1.135.

- Dev dependencies, measured across the whole `3.0.0`→`4.0.0` span rather than
  per pull request: `vitest` and `@vitest/coverage-v8` 4.1.10 → 4.1.11, `eslint`
  10.8.0 → 10.9.0, `typescript-eslint` 8.66.0 → 8.67.0, `@types/node` 26.1.2 →
  26.2.0, `knip` 6.31.0 → 6.32.2. All within the declared ranges, so only the
  lockfile moves. **TypeScript stays on 6.0** — `typescript-eslint` declares
  `typescript >=4.8.4 <6.1.0`, so 7.x would break type-aware linting outright.

- A development-scope advisory (`nanoid`, high, transitive through vitest) was
  cleared. It never shipped: the published package has zero runtime
  dependencies, which `verify:package` asserts on every run.

- The Extension Host and web fixtures declare `^1.134.0` to match, and the
  `VSCODE_VERSION` example in `fixtures/README.md` moves off 1.131.0, which
  would no longer activate them.

### Fixed

- **A quadratic regex is gone from the fake file watcher.** `/\/+$/`, stripping
  trailing separators, made the engine retry the greedy `\/+` from every position
  before `$` rejected it — quadratic in the number of separators, and CodeQL
  flags it as `js/polynomial-redos`. **It was not a vulnerability here**: the
  input is a `RelativePattern` the *test author* constructed, and nothing
  untrusted reaches a fake. It is fixed because `src/testing/` is published code
  and the defect is real regardless of who can reach it. Counting backwards is
  linear and reads better than the regex did; behaviour is identical.

- **`SECURITY.md` listed the wrong supported versions.** It still described
  `3.0.0-alpha.x` as "not published to npm yet" and `2.1.x` as holding `latest`
  — both untrue since 3.0.0 shipped on 2026-08-08 and took the tag. The table
  now names 4.0.x, 3.0.x and 2.1.x.

## [3.0.0] - 2026-08-08

The 3.x line leaves prerelease. Nothing in the API changed from
`3.0.0-alpha.3` — this release moves the `latest` dist-tag, which is the part
that was still pending.

**`npm install @kkdev92/vscode-ext-kit` now installs the framework.** 2.x was a
utility library with a different shape; it continues on `v2-maintenance`, and
anything pinned to `^2.x` resolves exactly as it did. Only a fresh, unpinned
install changes.

### What arrived across the alphas

Read the 3.0.0-alpha.1 entry below for the shape of the thing — an
immutable plan, compiled and validated before VS Code is touched, run by a host
that owns one cleanup path. The two alphas after it were consumer-driven, and
what they fixed says something about how this was built:

- 3.0.0-alpha.2 — a setting that means "unset", and
  the other half of the workspace-trust API. The first found a real bug in the
  extension that motivated it on its first run: two settings the manifest
  declared as `"integer"` while the code had always accepted null and documented
  it as "no limit".
- 3.0.0-alpha.3 — declaring what `activate` resolves
  to, so an extension that publishes an API stops keeping a mutable module
  variable and hoping a hosted service filled it.

Every one of those came from migrating a real extension, not from reviewing this
repository. Three now run on it, each verified in a real Extension Host.

### Fixed

- **A tree view's drop payload is checked rather than cast.** `handleDrop`
  parsed the data transfer and asserted `string[]`. `handleDrag` writes that
  payload, but the mime type is the extension's own declared string and any
  producer that writes it lands in the handler — so a number, `null` or an array
  of objects could reach `onDrop`, which promises `readonly string[]`. Found by
  a whole-codebase security review; filed as robustness rather than a
  vulnerability, since the impact lives in consumer code.

## [3.0.0-alpha.3] - 2026-08-08

Three gaps a third migration found. What is *not* here is as deliberate: two
other candidates were rejected on the line between what the framework owes an
extension and what an extension owes itself.

### Added

- **`defineExtension({ exports })`.** Some extensions publish an API — the
  built-in Markdown preview reads `extendMarkdownIt` off one, and anything else
  reads `extensions.getExtension(id).exports`. VS Code takes that value from
  whatever `activate` resolves to, and it is normally built from services, which
  do not exist until the application has started. Without a declaration the only
  way to produce one was a mutable module variable that a hosted service filled
  and `activate` read back. `exports` is that declaration: the framework builds
  the value after every hosted service has started, from the same instances
  everything else got, and resolves `activate` to it. Not a way to reach the
  container — the framework resolves it, and a service stays reachable only
  where it was declared.

### Changed

- **The `vscode` mock accepts `setContext`.** It is a VS Code built-in that no
  extension registers, so rejecting it as an unknown command was the mock lying
  about the platform — and mirroring a setting into a `when` clause is common
  enough that every such extension would have had to work around it. Narrow on
  purpose: other built-ins still reject, because they have effects a mock cannot
  stand in for and resolving `undefined` would let a test claim it did something
  it never did.

### Fixed

- **The quick-input adapter no longer reads `vscode` while being built.** Every
  capability adapter is constructed at activation whether the extension declares
  that capability or not, and this was the only one that read a `vscode` value
  doing so (`QuickInputButtons.Back`) — which made it something every test double
  had to supply, including for extensions that never open a quick pick. It is a
  getter now.

### Considered and rejected

- **A log-level floor in the framework.** Two extensions have hand-written the
  same thirty lines, which normally argues for moving it — but a
  `LogOutputChannel` is the platform's answer and the level belongs to the user,
  per channel, persisted, in the Output panel. Both of those extensions kept a
  `logLevel` setting from before that was true. Making it cheap to keep a setting
  that duplicates a platform control is not something the framework should do.
- **`isDisposable` matching functions.** A function carrying `dispose` is not
  disposed by the container, silently. Widening the check would blur a contract
  that is currently one shape and clear, and the case that raised it — a
  debounced callback — is better owned by a hosted service, which is where it
  ended up. No consumer has actually shipped the shape.

## [3.0.0-alpha.2] - 2026-08-08

Both of these came from migrating a second extension onto this. Neither showed
up in this repository's own tests, because neither is something the framework
uses itself — they are only reachable from the consumer side.

They are worth the release on their own, but the way the first one landed is the
better argument for it: once `assertManifestMatches` could compare a nullable
setting, the first run against that extension found two settings whose manifest
declared `"integer"` while the code had always accepted null and documented it
as "no limit". A feature the extension shipped, that its settings editor would
not let anyone use.

### Added

- **`setting.nullable`.** A setting that means "unset" is an ordinary VS Code
  pattern and none of the builders could express it. The manifest has to declare
  `["integer", "null"]` before the settings editor will accept a null default —
  VS Code reports `"type": "string"` with `"default": null` as an error — and a
  spec whose `validate` rejects null makes every lenient read of a cleared
  setting fall back to the default. The two halves have to move together, which
  is why this is a builder rather than a note in the docs. It wraps any spec:
  the default carries over unless you pass one, and an enumerated spec gains
  `null` at the front, where `enumDescriptions` expects it.
- **`workspace.onDidGrantWorkspaceTrust` on the `vscode` mock.** With
  `isTrusted` alone, an extension that declines to read something in an
  untrusted window has no way to notice when trust is granted. The host is
  restarted only if some extension's *enablement* changes, and an extension that
  declared `untrustedWorkspaces.supported` was already enabled — so it is
  re-activated only if some other extension happens to flip, which it cannot
  count on. These two are the whole stable trust API; the rest of that surface
  is proposed.

### Changed

- **`SettingSpec.type` accepts a list**, as JSON Schema does, and the new
  `SettingValueType` includes `'null'`. Only `assertManifestMatches` read this
  field, and it now compares types as a set — `["string","null"]` and
  `["null","string"]` are the same schema, and a reorder is not worth failing a
  build over. `enum` stays order-sensitive, because `enumDescriptions` pairs
  with it positionally.

### Fixed

- **`assertManifestMatches` could not agree with a nullable setting.** It
  compared `type` with `!==`, so an array never matched whatever the source
  said, and the first extension to declare one had to normalise its manifest
  before the check would run at all. The pasteable JSON it prints carries the
  union too, which matters because that JSON is what it tells the reader to
  copy.

## [3.0.0-alpha.1] - 2026-08-08

**A different kind of package.** 2.x is a utility library you call from your own
`activate()`. 3.x is an application framework that owns activation and
deactivation, and that you hand modules to. The capability APIs came across; the
application shape did not.

Published on the **`next`** dist-tag. `latest` stays on 2.x, which continues on
`v2-maintenance`, so nothing installs this by accident:
`npm install @kkdev92/vscode-ext-kit@next`.

There is no `3.0.0-alpha.0` on npm. Its tag exists and its release workflow
failed before publishing anything — release tags are immutable here, so the fix
took the next number rather than the same one.

Every v2 capability has an equivalent here, and an existing extension has been
migrated onto it end to end — commands, views, webviews, settings, storage,
secrets and all — and verified in a real Extension Host. That migration is where
most of what follows comes from: it found abilities the framework could not
express, ceremony it was making the consumer write, and defects none of the
framework's own tests could see.

### Added

- **`defineExtension` / `defineModule` / `compileApplication`.** A module declares
  commands, services, hosted services, settings, storage, secrets, file watchers,
  status bar and language status items, tree views, and raw registrations, as
  data. `compileApplication` validates the whole declaration -- duplicate ids,
  missing services, dependency cycles, captive dependencies -- and produces a
  deeply immutable plan. Preflight runs at import time, before any VS Code API
  call.
- **`ApplicationHost`.** A state machine with one cleanup path: `stop()` runs
  exactly once, unwinds framework-owned resources in reverse order, and holds a
  shutdown budget (3s by default) inside VS Code's 5s race.
- **Operations.** Every command invocation and watcher batch runs with an id, a
  logger carrying its fields, a combined `AbortSignal`, a progress session, and a
  resource scope disposed when the work settles.
- **Two scope kinds.** `RegistrationScope` (synchronous) and `ResourceScope`
  (asynchronous, LIFO, error-aggregating), because VS Code never awaits an async
  `dispose()`.
- **A dependency container.** Singleton and transient lifetimes, synchronous
  factories, container-owned disposal in reverse creation order.
- **Capability ports.** The core is vscode-free; the real API lives behind ports
  in `src/vscode/`.
- **`@kkdev92/vscode-ext-kit/testing` grew a Test Host.** `createTestHost` runs a
  _production_ plan against fakes, with singleton overrides and leak assertions.
  Every fake and its real adapter share one contract suite.
- **Typed settings.** `defineSettings` + `setting.*` fix keys, types, defaults and
  contribution scope in one declaration; reads take a scope; `watch` fires only
  when a key's effective value actually changed.
- **Declared storage and secrets.** `defineStorage` (versioned, validated,
  migrated, optionally syncable) and `defineSecret`, both injectable under their
  own token.
- **A module can declare an ambient service set.** `defineModule` takes a
  `{ uses }` options object, and every handler in the module receives that set
  merged under its own `inject`. A name in both is a definition-time error
  rather than a shadowing rule. Services are excluded, because a service's
  dependencies _are_ the graph preflight validates. `Injected<typeof uses>`
  names the resulting shape, so the bundle a feature receives is derived rather
  than hand-written.
- **Six services on every handler's context**, without declaring them:
  `notify`, `ask`, `l10n`, `editors`, `commands` and `status`. Not a second way
  in — `context.notify` resolves the same token an `inject` would, out of the
  same container, exactly as `context.logger` already did. They are lazy and
  non-enumerable, so an application that never notifies builds no notifier and
  a spread of the context resolves nothing.
- **`Commands`, `FileWatchers` and `Operations` tokens**, for the runtime half
  of three abilities that already had a declaration: invoking a command as
  opposed to registering one, a glob the user just typed as opposed to a
  declared one, and work that did not start in a handler.
- **`assertManifestMatches`**, published so a consumer can keep `package.json`
  in step with what `src` declares. It names every disagreement at once and
  prints the JSON to paste; it found four real drifts the first time it ran
  against a migrated extension.
- **`Log`**, for a service that has no operation to take `context.logger` from.

### Changed

- **Typed storage keeps 2.x's envelope format**, so values written by a 2.x build
  are read by a 3.x build.
- **Errors are not presented for you.** A command's result and its rejection both
  reach the caller; the Command Palette already shows a dialog and a keybinding
  already warns.
- **One way in per ability.** Every capability is reached through a declaration
  or an injected token, never through both a standalone function and a
  declaration. `Notifications`, `QuickInput`, `Editors`, `Localization` and
  `Webviews` are services; status bar items, language status items, tree views,
  webview views, watchers, settings, storage and secrets are declarations. The
  root export is 74 values, down from 164.
- **A declaration and a runtime token are not two ways in.**
  `module.fileWatchers.add` is for a glob known when the code is written;
  `FileWatchers.watch` is for one the user just typed. Same split as
  `defineStatusBarItem` against `StatusBar.flash`, and `context.progress`
  against `Operations.run`. Each pair is one ability with a definition-time and
  a runtime entry.
- **A text editor command receives an `ActiveEditor`** — the same object
  `Editors.active` returns — so a feature works under either declaration.
- **Usability outranks a design line that costs the consumer something.** Three
  lines moved on that basis: the pure helpers (`debounce`, `retry`, the
  formatters) are on the root barrel as well as their subpaths, because the
  subpaths exist for webview bundles that cannot import the root at all;
  `toPickItem` and `toPickButton` turn out to be vscode-free, since VS Code
  recognises a theme icon by its `id`; and `status` belongs in the standard
  context set, because `StatusBar.flash` is exactly what a handler body says to
  the user.
- **`confirm`'s remembering button says what it does.** The default label is
  `'Yes, Always'`, not `"Don't Ask Again"` — pressing it answers yes _and_
  records consent to every later call, and a dismissal-sounding label on a
  confirmation dialog is the last place for that to blur. `rememberText`
  overrides it, like `yesText` and `noText`.
- **Storage and secrets validate before they store.** The read side is lenient
  by design, so an unchecked write failed nowhere at all: the value was simply
  gone the next time anyone looked. A schema that coerces has its output stored,
  so the next read agrees with the write.
- **A webview's `script-src` drops `cspSource` once a nonce is supplied.**
  Source expressions and nonces are alternatives in CSP Level 3 — a script
  matching either one runs — so keeping both let anything under
  `localResourceRoots` execute with no nonce, which is the whole guarantee the
  nonce exists for. VS Code's own webviews emit `script-src 'nonce-x'` alone.
- **Services get a logger**, instead of being handed a raw memento to build one
  from, and can inject a declared storage, setting or secret like a handler can.
- **Editor access is `Editors`**, replacing 20 free functions that each took a
  `vscode.TextEditor`. `editors.active` answers the "is there an editor?"
  question once, at the top of a handler.
- **Tree providers moved onto the foundation.** `BaseTreeDataProvider` and
  `SimpleTreeDataProvider` are vscode-free, a row is plain data, and an icon is
  a theme icon id (`icon: 'folder'`). The adapter builds the platform's
  `TreeItem`.
- **Webviews are declared or injected.** `module.webviews.addView` for a view,
  `module.webviews.restorePanel` for a panel that survives a window reload, and
  the `Webviews` token for opening one from a handler.
- **Cancellation is an `AbortSignal` everywhere.** Anything that took a
  `CancellationToken` — retry attempts, batch resolution, progress steps — takes
  a signal, and `context.signal` already combines the operation's cancellation
  with the user's.
- **`./ui` is retired.** Its contents were the vscode-bound picker functions,
  which the `QuickInput` service replaces.
- **ESM only, explicitly.** `require()` of any subpath fails, and CI proves it
  against the packed tarball rather than asserting it in prose.
- **Consumers need `ESNext.Disposable` and an `AbortSignal` lib** (`DOM`,
  `WebWorker` or `@types/node`) in `lib`. The public types name both.
- **`vitest` is declared as an optional peer dependency**, for the
  `./testing/vitest` subpath.

### Removed

The application shape v2 implied is gone: `createExtensionKit`, `safeExecute`
and the manual `context.subscriptions` bookkeeping they required.
`defineExtension`, operations and `host.stop()` replace them.

The standalone helpers went with it. Every ability survives; the way in changed:

| Removed                                                                                                                                                                                                     | Now                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `showInfo` `showWarn` `showError` `confirm`                                                                                                                                                                 | `Notifications` token                               |
| `withProgress` `withSteps`                                                                                                                                                                                  | `context.progress.run` / `.steps`                   |
| `pickOne` `pickMany` `inputText` `wizard`                                                                                                                                                                   | `QuickInput` token                                  |
| `createStatusBarItem`                                                                                                                                                                                       | `defineStatusBarItem` + token                       |
| `showStatusMessage` `createStatusMessage`                                                                                                                                                                   | `StatusBar` token: `flash`                          |
| `createSecretStore`                                                                                                                                                                                         | `Secrets` token                                     |
| `applyEditsGrouped`                                                                                                                                                                                         | `editors.active.editStages`                         |
| `createLanguageStatusItem`                                                                                                                                                                                  | `defineLanguageStatusItem` + token                  |
| `createFileWatcher` `watchFile`                                                                                                                                                                             | `module.fileWatchers.add`                           |
| `createTreeView` `createDragAndDropController`                                                                                                                                                              | `module.treeViews.add`, with `dragAndDrop` declared |
| `createWebviewPanel` `registerWebviewView` `registerWebviewPanelSerializer` `loadHtmlTemplate`                                                                                                              | `Webviews` token / `module.webviews.*`              |
| the 20 editor functions                                                                                                                                                                                     | `Editors` token                                     |
| `l10n` `plural` `formatDate` `formatNumber` `formatRelativeTime` `getLanguage` `isLanguage`                                                                                                                 | `Localization` token                                |
| `createTypedStorage` `createGlobalStorage` `createWorkspaceStorage` `createSecret*`                                                                                                                         | `defineStorage` / `defineSecret` + token            |
| `createNotifier` `createProgressRunner` `createManagedStatusBarItem` `createManagedLanguageStatusItem` `createManagedFileWatcher` `createWizard` `createSettingsAccessor`                                   | built by the host                                   |
| `createApplication` `compileApplication` `createApplicationHost` `runtimePreflight`, the scope constructors, the logger factories, the host state machine, and the nine `createVSCode*Capability` factories | `defineExtension`                                   |

Three more arrived after a trial migration of a real extension found that v3
could not express them: `Secrets`, for secrets the _user_ names (`defineSecret`
declares a key the extension knows about at definition time, which is a
different ability); `StatusBar.flash`, for a message with no item of its own;
and `editors.active.editStages`, for several edits in order that land as one
undo step.

Two abilities were rebuilt on the v3 side _before_ their v2 form was removed,
rather than dropped: weighted multi-step progress is `context.progress.steps`,
which still reports cancellation as a value rather than a thrown error, and the
transient status message is `status.flash`, which is a state the existing item
passes through instead of a second item created and disposed on a timer.

`listStorageKeys` has no v3 equivalent and is simply gone: a declared storage
knows its own key.

### Fixed

Findings from a full source and test review, each with a regression test:
deactivation ownership and the shutdown deadline, deep plan immutability, webview
RPC envelope validation before any state change, Standard Schema v1 conformance
with a synchronous-only gate, secret redaction in schema failures, atomic
legacy-key storage migration, file watcher construction rollback, per-attempt
retry signals, single-key setting watches, and the fidelity of the fakes and the
mock kit (settings `affects` semantics, listener removal, watcher pattern
routing).

A second, independent read of the whole tree turned up these, each re-verified
against the source before it was changed:

- **`ResourceScope.own` discarded a `dispose()` that returned a promise.**
  `Registration.dispose` is typed `unknown`, and TypeScript accepts a
  promise-returning method wherever `void` is expected, so such a resource
  arrived without a complaint and its teardown was never awaited. The cleanup
  now hands the promise back to be awaited in place. `RegistrationScope` refuses
  one outright — closing ingress synchronously is its whole purpose.
- **`setKeysForSync` ran before runtime preflight.** It writes to persistent
  storage and survives a failed activation, so an application that then refused
  to start left the platform holding a claim nothing backed. Preflight now runs
  first, before anything in activation touches VS Code.
- **Module rollback stopped at its first failing phase.** Both scopes are
  detached until the module commits, so a registration whose `dispose()` threw
  took the module's resources with it — and replaced the activation error with
  the cleanup error. Each phase is attempted independently, and the cause
  propagates while the consequence is reported.
- **A declared webview view's RPC channel had no teardown path.** Each resolve
  built one and nothing closed it. It is now owned for exactly as long as its
  incarnation, and whatever is still on screen when the module unbinds is closed
  with it.
- **`request()` on the webview RPC could throw synchronously** — the
  `postMessage` call is evaluated as an argument, so a disposed webview escaped
  the method as an exception where the signature promises a promise, stranding
  the entry it had already placed in `pending`.
- **Undo boundaries belonged to the first and last stage in the list**, not to
  the first and last that actually edit. A stage that decided it had nothing to
  do took its boundary with it, and one undo swallowed whatever the user did
  next to it.
- **A tree load that started before a refresh repopulated the cache** it had
  just been cleared from, so the next query was served pre-refresh children. The
  trigger is ordinary: a watcher fires while a node is expanding.
- **Three things were identified by what they said rather than by which they
  were**: a status flash by its text (so the same message twice let the first
  handle clear the second), a debounce `maxWait` timer by an overwritten handle
  (leaving the old one armed to fire a trailing invocation), and an RPC handler
  registration by its method name (so disposing a registration you had just
  replaced silently unregistered the replacement — fixed on both endpoints).
- **A log line was dropped whole when its fields could not be serialized.**
  Circular references, `BigInt` and throwing getters all make `JSON.stringify`
  throw; the entry now survives with less in it.
- **The recommended Vitest alias omitted `UIKind` and `extensions`.**
  `import * as vscode` reads named exports, and the environment adapter reads
  `vscode.UIKind.Web` during preflight — so activating through the documented
  path threw on every application while every unit test passed. A test now
  derives the required set from the adapter sources.
- **The mock kit had no `languages` provider registrations.** `createTestHost`
  binds a plan's managed raw registrations like anything else, so an application
  registering a hover provider could not start at all.
- Narrower: `isThenable` missed a callable thenable, and the injected dependency
  record was built on `Object.prototype`, where a dependency named `__proto__`
  would have changed the prototype instead of becoming a property.

## [2.1.0] - 2026-08-01

The rest of the first downstream adopter's report: the places where the library
worked as documented but made the caller write the boilerplate, or reach past it
for the raw API. Nothing here is breaking, though `withSteps` now reports a
cancellation it previously threw.

### Added

- **`@kkdev92/vscode-ext-kit/testing/vitest-config`** exports
  `vscodeExtKitVitestConfig`, a mergeable Vitest config that is the entire
  setup:

  ```ts
  export default mergeConfig(vscodeExtKitVitestConfig, defineConfig({/* yours */}));
  ```

  It pairs `resolve.alias` (pointing `vscode` at the new
  `@kkdev92/vscode-ext-kit/testing/vitest`, which re-exports the mock as the
  named exports `import * as vscode` reads) with the `server.deps.inline` entry
  that keeps this kit from being externalized. Both halves are required and each
  fails confusingly alone, which is why they now ship together. Unlike
  `vi.mock('vscode', ...)`, an alias also reaches a prebuilt `dist/` bundle, so
  `activate()` can be tested for real. `@kkdev92/vscode-ext-kit/testing` itself
  stays runner-agnostic; only the two new subpaths import `vitest` (declared as
  an optional peer).

- **`@kkdev92/vscode-ext-kit/webview-client`** ships the webview-side end of
  `createWebviewRpc` — previously a 51-line reference implementation in a JSDoc
  comment that every adopter copied into their webview bundle by hand, untyped
  and frozen at whatever version they copied. `createWebviewRpcClient<S>()` is
  written against the same `WebviewRpcSchema` as the host (both sides now build
  on a shared, vscode-free `protocol.ts`), so the contract cannot drift, and it
  mirrors the host's semantics: `request` with `timeoutMs`/`signal` whose
  cancellation propagates across the wire, `onRequest` handlers with an
  aborting `ctx.signal`, `emit`/`onEvent`, and `dispose`. Pass
  `{ vscodeApi: acquireVsCodeApi() }` when your webview already acquired the
  API — VS Code allows exactly one call — or omit it and the client acquires it.
  Wire compatibility is pinned by loopback tests running the published client
  against the published host in both directions.
- **`@kkdev92/vscode-ext-kit/format`** exposes the vscode-free `Intl` core
  (`pluralFor`, `formatNumberFor`, `formatDateFor`, `formatRelativeTimeFor`,
  `getOrCreateCached`) as a subpath alongside `./timing` and `./retry`. These
  existed but were only reachable through the root barrel, which drags in
  `vscode` — defeating the point for a webview bundle.
- **`./package.json` is exported**, so `require('@kkdev92/vscode-ext-kit/package.json')`
  works for build scripts that bake the resolved version into a bundle. Node's
  ESM resolver rejects any subpath an `exports` map doesn't list, so this needed
  saying explicitly.
- **`PickOptions` gained `buttons`, `onTriggerButton`, and `onTriggerItemButton`.**
  `toPickButton` shipped in 2.0.0 with nowhere to use it: `pickOne`/`pickMany`
  resolve with the selection and exposed no trigger event, so a press could not
  be handled without abandoning them for a raw `createQuickPick`. Both handlers
  receive the live `QuickPick`, so a row action can rewrite `items`, set `busy`,
  or `hide()`. Passing any of the three routes the picker through
  `createQuickPick`, as `prompt` already did. `PickOptions` is now generic in the
  item type (`PickOptions<T>`, defaulting to `vscode.QuickPickItem`) so
  `onTriggerItemButton`'s `item` is typed; existing bare `PickOptions`
  annotations still compile.
- **`SimpleTreeDataProvider.addItem(item, { parentId?, index? })`** inserts at a
  position instead of appending. Introducing a group that has to stay on top — a
  "Favorites" node — previously meant `setItems`, which rebuilds the tree and
  collapses all of it. `index` is clamped, so `0` is always first and anything
  past the end appends. The `addItem(item, parentId)` form is unchanged.
- **`withPagination(items, pageSize, { label?, command?, iconPath? })`** can put a
  `command` on the "Load more…" row, making it clickable. Without one the row
  stays inert and `getChildrenOf` matches `LOAD_MORE_ID` itself, as before —
  every caller was writing the same `.map()` to graft a command on. A bare string
  third argument still means `{ label }`.
- **`createVSCodeMock` covers the APIs an extension reaches for and the kit
  itself never calls**: `version` (the top-level one — `TextDocument.version` is
  a document revision and was the only `version` present), `ColorThemeKind`,
  `TextEditorRevealType`, `window.activeColorTheme`,
  `window.onDidChangeActiveColorTheme`, `window.showOpenDialog`, and
  `window.showSaveDialog`. `window._setColorTheme(kind)` is the test hook that
  switches theme _and_ notifies listeners. Theme detection plus a change
  listener is close to universal in extensions that render anything, and none of
  it was mockable.
- **`MockFn` describes more of `vi.fn`/`jest.fn`**: `mock.results` (the only way
  to assert on the object a factory mock _returned_, e.g. the channel from
  `window.createOutputChannel`), plus `mockReturnValueOnce`,
  `mockResolvedValueOnce`, `mockRejectedValue`, `mockRejectedValueOnce`, and
  `mockImplementationOnce`. Both runners already had all of these; the interface
  simply didn't mention them, so a test using one didn't typecheck. `results`
  includes the `'incomplete'` variant both runners emit for an in-flight call.

### Fixed

- **`resolvePositionsBatch`/`resolveOffsetsBatch` recognize the same line
  breaks as VS Code.** The one-pass line-start table split on `\n` only, but
  VS Code's text buffer also treats a lone `\r` as a line terminator — so on a
  document containing a bare carriage return, the batch helpers disagreed with
  `TextDocument.positionAt`/`offsetAt` about every position after it, producing
  ranges that edit the wrong text. LF and CRLF documents were always correct
  and are unchanged.
- **File-watcher ignore globs are anchored.** `*.log` compiled to an unanchored
  regex that also matched inside `x.log.txt` and `foo.logs`, silently swallowing
  their events. Glob patterns now match a whole path segment at the end of the
  path, as glob semantics say they should; `**/`-style patterns behave as
  before.
- **Settled requests detach their abort listeners.** `retry`'s inter-attempt
  wait and both webview RPC endpoints (`request` on the host and the client)
  registered an `abort` listener on the caller's `AbortSignal` and never
  removed it on the success path — an `AbortController` reused across many
  operations accumulated one dead listener per call for as long as it stayed
  un-aborted. `toAbortSignal` had the same shape (one token listener per call)
  and now memoizes one bridge signal per token via a `WeakMap`, so repeated
  calls return the same `AbortSignal` instead of stacking listeners on a token
  that may never fire.
- **File-watcher batches reach every listener even when one unsubscribes
  mid-delivery.** `flushNow` iterated the live listener array, so a listener
  disposing itself (a one-shot subscription) shifted the array and skipped the
  next listener for that batch. Delivery now goes to a snapshot — the same
  contract VS Code's own `EventEmitter` has.
- **The testing kit's value classes now match the real `vscode` semantics**
  (each verified against the microsoft/vscode implementation): `Range`
  normalizes a reversed start/end pair by swapping (so a reversed `Selection`
  exposes its `active` position as `start`, like the host does);
  `EventEmitter.fire` delivers to a listener snapshot; QuickPick/InputBox
  subscription `dispose()` actually unhooks the listener (it was a recorded
  no-op); `Uri.joinPath` resolves `.`/`..` segments — which `watchFile()`'s
  own parent-directory pattern relies on — and `Uri.parse` extracts the scheme
  instead of hardcoding `file`. Each divergence let a test pass against
  behavior the extension host would never produce.
- **Typed storage reads pre-kit plain values instead of `undefined`.** A value
  stored before this kit was adopted isn't wrapped in the kit's storage
  envelope; `get()` read `.value` off it anyway, returning `undefined` on a
  non-nullable `T` while `has()` said `true` — adopting typed storage over
  existing extension state silently read back nothing. A non-envelope value now
  reads as **schema version 0**: `migrations[0]` can convert it, and without one
  it flows into validation unchanged. Either way it's re-persisted in envelope
  form after the first read.

### Changed

- **`engines.node` raised from `>=22.0.0` to `>=22.12.0`** — the honest floor:
  consuming this native-ESM package from a CommonJS extension without a bundler
  relies on `require(esm)`, which Node stabilized in 22.12. ESM/bundled
  consumers were fine on 22.0, but the field describes what every supported
  consumption mode needs. README now documents the bundler-free CJS path.
- **`WebviewRpcSchema` and `WebviewRpcRequestOptions` moved to a shared,
  vscode-free `protocol.ts`** so the new webview client is typed against the
  exact same contract as the host. Both are re-exported from their previous
  home — every existing import keeps working.
- **`withSteps` reports mid-step cancellation as `cancelled` instead of
  throwing.** Only the gap _between_ steps was checked, so a step handed
  `toAbortSignal(token)` — the usage the JSDoc recommends — rejected with an
  `AbortError` that passed straight through, leaving `result.cancelled` false and
  forcing callers to write both a `cancelled` branch and a `try`/`catch` with
  `isCancellation()`. Cancellation now always comes back as
  `{ completed: false, cancelled: true }` with the results gathered so far,
  matching `run`/`tryRun` and `wizard`. A `vscode.CancellationError` thrown by a
  step is treated the same way, and any other error still propagates. Code that
  only caught the rejection will now see a `completed: false` result rather than
  an exception.

## [2.0.1] - 2026-08-01

Fixes found by the first downstream adopter to migrate a full extension onto
2.0.0. Two real bugs, and documentation that sent readers the wrong way.

### Fixed

- **`withTimeout` no longer strands a caller's promise.** Passing an
  already-aborted `options.signal` made it throw synchronously before attaching
  any handler to a promise-form `operation` — and that promise was created back
  at the call site, during argument evaluation. If it later rejected (a worker
  exiting, say), nothing was there to catch it and the extension host logged an
  unhandled rejection. Its rejection is now claimed before the throw.
  Function-form operations were never affected and still aren't started when the
  signal is already aborted.
- **`SimpleTreeDataProvider` stops collapsing nodes you asked to be expanded.**
  A `collapsibleState` of `Expanded` now survives `setChildren` and `addItem`,
  and is honored when passed to the constructor, `setItems`, or either of those
  mutators — previously all three paths overwrote it with `Collapsed`, so a group
  built expanded either never opened or folded shut on every partial update. A
  parent that had no children is still promoted to `Collapsed` when children
  arrive, and still drops to `None` when its last one goes away.

### Documentation

- `WebviewRpcSchema`'s `webviewRequests`/`hostRequests` docs described the
  wrong direction. Both fields are named after the side that _answers_ the
  request (`webviewRequests` are sent with `rpc.request`, `hostRequests` bound
  with `rpc.onRequest`) — the types always worked this way. The convention, and
  why it differs from the send-direction naming used for events, is now spelled
  out on the interface and in the README.
- `PickItemDisplay.buttons` and `toPickButton` now say plainly that item buttons
  cannot be handled through `pickOne`/`pickMany`, which resolve with the
  selection and expose no trigger event. Use `vscode.window.createQuickPick`
  directly. (Making them work through `pickOne` is tracked for a later release.)
- README states the `^1.125.0` VS Code requirement up front, notes that the floor
  propagates to dependents, and explains the `@types/vscode` lag behind the
  weekly VS Code release line.
- MIGRATION.md claimed `createSecretStore`'s `keys()` was feature-detected. It
  isn't, and doesn't need to be: `SecretStorage.keys` has been stable since
  1.105, well under this library's floor.

## [2.0.0] - 2026-07-31

Follows the current VS Code release line. `engines.vscode` and the
`@types/vscode` the library compiles against are now the same version, which is
what keeps the declared floor honest — and raising the floor is what makes the
VS Code APIs added since 1.96 usable without feature detection.

Major rather than minor: raising `engines.vscode` cascades to every extension
that depends on this library.

### Added

- **`toPickButton(icon, opts?)`** builds a `vscode.QuickInputButton`, accepting a
  codicon name in place of a hand-built `ThemeIcon` exactly as `toPickItem` does
  for item icons. `opts.location` places the button in the title bar, inline, or
  inside the input box (`QuickInputButtonLocation`, stable since 1.109);
  `opts.toggled` makes it an on/off toggle (`QuickInputButton.toggle`, also
  1.109). VS Code flips `toggle.checked` in place on the button you passed it
  before firing the trigger event, so read the state back off the same object.
  Note that `location` is ignored for buttons attached to an item via
  `PickItemDisplay.buttons` — VS Code always renders those inline.
- **`prompt` on `pickOne`/`pickMany`** (new `PickOptions`, extending
  `vscode.QuickPickOptions`) shows instructional text below the filter box and
  above the items (`QuickPick.prompt`, stable since 1.108). `showQuickPick` has
  no prompt, so passing one routes the picker through `createQuickPick` — the
  same path async items already take. That path does not honor
  `onDidSelectItem`. A synchronous list is assigned before `show()` and never
  raises `busy`, so it does not flash empty.
- `createVSCodeMock` gained `QuickInputButtonLocation` and `secrets.keys()`.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.96.0` to `^1.125.0`. Extensions
  depending on this library must raise their own `engines.vscode` to match.
  `^1.125.0` is a minimum, so hosts on the current 1.131 line are covered.
- `@types/vscode` stays at `~1.125.0` — the newest published type package.
  Note that VS Code moved from monthly to weekly releases in March 2026 and
  DefinitelyTyped no longer publishes a package per release, so `@types/vscode`
  trails the stable channel (1.125 was published 2026-06-17 against a 1.131
  stable). The floor tracks the types, not the stable channel.

### Fixed

- **`pickOne`/`pickMany` swallowed the error when an async item list rejected.**
  Disposing a _visible_ quick pick makes VS Code fire `onDidHide`
  (`ExtHostQuickInput.dispose` calls `_fireDidHide`), so the teardown on the
  rejection path re-entered the hide handler and resolved the promise with
  `undefined` before `reject` ran. Callers saw a plain cancellation instead of
  the failure. The exit paths now claim the promise before tearing down, the
  same way `wizard.ts` already did. `createVSCodeMock`'s `hide()`/`dispose()`
  were inert, which is why no test caught this; they now fire `onDidHide` on a
  visible quick input like the real API, so the whole class of bug is testable.
- **The declared `^1.96.0` floor had been inaccurate since 1.0.0.** The UI/views
  redesign added `resourceUri` to `PickItemDisplay`/`toPickItem`, but
  `QuickPickItem.resourceUri` only exists from VS Code **1.108** — building the
  library against `@types/vscode@1.96.0` fails with `TS2353`. On hosts older than
  1.108 the property was silently dropped, so `resourceUri` quietly did nothing
  rather than failing loudly. Because `engines.vscode` now matches the types the
  library compiles against, the compiler enforces the floor and this class of
  drift cannot recur unnoticed.

### Removed

- `SecretStore.keys()` no longer feature-detects `SecretStorage.keys()` at call
  time. That API is stable from VS Code ~1.105, which the new floor guarantees,
  so the runtime probe and its `requires VS Code 1.105+` rejection are gone —
  calls that previously rejected on old hosts now just work. `SecretStore.keys()`
  never resolved to a wrong value, so no behavior change on supported hosts.
- The wizard's `QuickPickStepConfig.prompt` no longer feature-detects
  `QuickPick.prompt`. It was already accepted and silently dropped on hosts
  below 1.108; the new floor guarantees it, so it is assigned directly.

## [1.1.0] - 2026-07-28

Fixes and additions from the first real 1.0 adoption, all reported from a
downstream extension's migration. Two of them made the published package
harder to use than the source tree suggested.

### Fixed

- **The documented test setup did not work for consumers.** Vitest
  externalizes `node_modules`, so `vi.mock('vscode', ...)` never reached the
  kit's own `import * as vscode from 'vscode'` and any test touching a kit
  function failed with `Cannot find package 'vscode'`. The README's
  `vitest.config.ts` example now includes the required
  `server.deps.inline: ['@kkdev92/vscode-ext-kit']`, with an explanation of
  why it is mandatory rather than a workaround.
- **Published sourcemaps pointed at files that were not shipped.** `dist`
  carries 74 `.js.map`/`.d.ts.map` files whose `sources` resolve to `../src`,
  but `src` was not in `files`. Consumers inlining the package saw a
  `Sourcemap ... points to missing source files` warning per module, and
  Go-to-Definition stopped at the `.d.ts`. `src` is now published, so both
  debugging and Go-to-Definition land on the real TypeScript.
- **`createVSCodeMock` was missing `workspace.applyEdit`**, which this
  library itself calls from `applyWorkspaceEdits`/`applyEditsGrouped` — so
  testing consumer code that used those helpers failed with
  `vscode.workspace.applyEdit is not a function`.
- `npm run build` now cleans `dist` first. Stale 0.x output (19 flat
  `*.d.ts` files whose sources no longer exist) survived rebuilds and
  misrepresented the API when read locally. Published tarballs were never
  affected (`prepublishOnly` already cleaned).

### Added

- **`s.nullable(inner)`** — accepts `null` in addition to the inner schema,
  mirroring `s.optional`. VS Code settings commonly declare
  `"type": ["string", "null"]` with a `null` default to mean "unset", which
  `s.optional` (which admits `undefined`) does not cover:
  `field(s.nullable(s.enum('compact', 'wide')), null)`.
- **`Logger.error` accepts `unknown`** — a `catch (error)` binding can be
  passed straight through (`catch (error) { logger.error(error, { file }) }`)
  instead of being normalized at every call site. `Error` instances keep
  their stack; anything else is stringified safely.
- **Mock coverage for the APIs extensions actually use**:
  `window.activeTextEditor` / `visibleTextEditors` (both directly assignable
  for test setup), `window.onDidChangeActiveTextEditor` /
  `onDidChangeTextEditorSelection` / `showTextDocument`,
  `workspace.workspaceFolders` / `getWorkspaceFolder` / `asRelativePath` /
  `openTextDocument` / `onDidChangeTextDocument` / `onDidSaveTextDocument`,
  and `env.clipboard`. Extending a namespace by hand is no longer the price
  of testing an ordinary extension.
- **A consumer smoke test** (`npm run test:smoke`, plus a CI job): packs the
  tarball, installs it into a throwaway project configured exactly as the
  README documents, then typechecks and runs tests against the _published_
  artifact — asserting the `vscode` mock reaches the kit's internals, all four
  entry points resolve, and no sourcemap warnings appear. Both packaging bugs
  above were invisible to the existing suite because it only ever tests
  `src/`.
- **A meta test** asserting every `vscode.*` member this library calls exists
  on `createVSCodeMock`, so a missing mock (like `applyEdit`) fails here
  rather than in a consumer's test run.
- `.gitattributes` normalizing line endings to LF, so `format:check` stops
  failing on Windows checkouts (`core.autocrlf` produced CRLF while Prettier
  is configured for LF).

## [1.0.0] - 2026-07-28

A ground-up redesign for type safety, performance and testability.
**Not backwards compatible with 0.x** — see [MIGRATION.md](https://github.com/kkdev92/vscode-ext-kit/blob/v1.0.0/MIGRATION.md) for a
complete 0.x → 1.0 mapping. Requirements are unchanged (VS Code `^1.96.0`,
zero runtime dependencies).

### Added

- **`createExtensionKit`** — one call in `activate()` wires a logger, a
  disposable scope, and logger-bound `run`/`tryRun`/command registration.
- **Schema-driven config**: `defineConfigSchema` + `field` + built-in
  Standard Schema-compatible `s.*` validators (or bring zod/valibot).
  Validated & cached reads, per-key change events, `watchSetting`,
  `checkPackageJsonSync`.
- **Typed webview RPC**: `createWebviewRpc` (request/response + events over
  `postMessage`, `AbortSignal`/timeout, auto-reject on panel close), plus
  `registerWebviewView` (sidebar) and `registerWebviewPanelSerializer`.
- **Wizard fluent builder**: type-accumulating `wizard().step(...).optionalStep(...)
.branch(...).run(...)` returning `Result` with the exact answered shape —
  async items (auto busy), async debounced validation, native back button and
  step counter.
- **`@kkdev92/vscode-ext-kit/testing`**: the vscode mock suite behind this
  library's own test suite, published as a framework-agnostic testing kit
  (`createVSCodeMock(vi)`, typed `createMockExtensionContext`, per-API mock
  builders). Works with vitest/jest/bun:test.
- **Subpath exports** `./timing` and `./retry` — vscode-free modules that
  webview bundles can import directly.
- Logger: `child(scope)` loggers, structured fields, `level` getter.
- Commands: compile-time command-ID checking via
  `registerCommands<'a.x' | 'a.y'>`, per-command `Disposable` map returns.
- Storage: TTL, Settings Sync (`syncable`), typed `onDidChange`, `tryGet`,
  multi-key `createSecretStore` with feature-detected `keys()`.
- Editor: `applyWorkspaceEdits`, `applyEditsGrouped`, offset/position batch
  utilities. TreeView: checkbox events, drag & drop helper, pagination
  helper. UI: `createLanguageStatusItem`, pick separators, `PickItem`
  value/display separation. std: `withTimeout`, debounce/throttle
  `leading`/`maxWait`/`flush`/`pending`/`signal`, retry `signal`/`timeoutMs`/
  `RetryExhaustedError`. `DisposableCollection` supports `using`
  (`Symbol.dispose`); new `createScope`.

### Changed

- **Breaking:** Logger uses a native `LogOutputChannel` by default and takes
  structured fields instead of printf varargs; telemetry goes through
  `vscode.TelemetrySender` (custom `TelemetryReporter` and `redactStackPaths`
  removed). The last Node API import is gone — the library no longer uses
  any Node built-in.
- **Breaking:** `safeExecute`/`trySafeExecute` → `run`/`tryRun` with
  cancellation classification: `CancellationError`/`AbortError` produce no
  error toast, log at debug level, mark `cancelled: true`, and are never
  rethrown.
- **Breaking:** config helpers (`getConfig`/`getSetting`/`setSetting`/
  `onConfigChange`) replaced by the schema API; notification
  `showWithActions` merged into `showInfo`/`showWarn`/`showError` with
  reference-resolved action maps; `WebView*` renamed to `Webview*`;
  `t()` → `l10n.t()`; editor thin wrappers (`getLineCount`/`getDocumentText`/
  `isDirty`/`getLanguageId`) removed; `getFilePath` returns
  `{ fsPath, uri }` and supports remote schemes.
- **Breaking:** storage envelope format (one write per set, version inside
  the envelope) — 0.x stored values are not read back; retry `jitter`
  defaults to `'full'`; CSP defaults flipped to safe (inline styles / https
  images opt-in).
- `src/` reorganized into domain folders; tests are now type-checked
  (`tsc -p tsconfig.tests.json` runs in `npm run typecheck`).

### Fixed

- `CommandHandler` rejected precisely-typed handlers the raw API accepts.
- Wizard `step.title` was ignored whenever step numbers were shown.
- Status bar `update()`/`set()` destroyed an active spinner;
  `showStatusMessage` reused one hardcoded item id across calls.
- `showWithActions` resolved actions by title string and broke on duplicate
  titles.
- Storage wrote every value twice (value + version keys, non-atomic).
- `SimpleTreeDataProvider.reveal()` could never work (no `getParent`);
  `removeItem` only worked at the root level.
- File watcher subscribed to event kinds it then filtered out, and deduped
  pending events in O(n) per event.
- Logger `migrate`-style config listener leaks and `DisposableCollection`
  add-after-dispose throwing instead of disposing.

## [0.5.0] - 2026-07-28

Maintenance release. The library's runtime behavior is unchanged — the work is in
platform support, toolchain currency, and release supply chain.

### Changed

- **Breaking:** `engines.node` raised from `>=20.0.0` to `>=22.0.0`. Node.js 20
  reached end of life on 2026-04-30. Node 24 (Active LTS) is recommended.
- CI now tests on Node 22, 24 and 26 (was 20, 22, 24).
- `engines.vscode` intentionally stays at `^1.96.0`. Every VS Code API this library
  uses was already stable at 1.96, so the floor is not raised for consumers.
- Development dependencies updated to current releases: ESLint 10.8,
  typescript-eslint 8.65, Prettier 3.9.6, Knip 6.29, lint-staged 17, Vitest 4.1.10,
  `@types/vscode` 1.125, `@types/node` 26. TypeScript stays on 6.0.x because
  typescript-eslint does not yet support TypeScript 7.
- `actions/checkout` and `actions/setup-node` upgraded to v7; release workflow gained
  type-check and dead-code gates matching CI.

### Security

- Releases are now published through **npm trusted publishing (OIDC)** with build
  provenance. The release workflow no longer references any repository secret, and
  the long-lived `NPM_TOKEN` has been retired.
- Resolved two high-severity `brace-expansion` denial-of-service advisories
  (GHSA-3jxr-9vmj-r5cp, GHSA-mh99-v99m-4gvg) in the transitive dependency tree.

## [0.4.0] - 2026-06-12

### Changed

- Toolchain modernized to ESLint 10, TypeScript 6 and Knip 6.
- WebView helpers now use portable VS Code APIs; `Intl` formatters in the
  localization helpers are cached; error notifications no longer block the caller.

### Fixed

- File watcher: single-star ignore patterns are matched correctly.
- Tree view: stale subtree cache entries are invalidated.
- Retry: abort listener leak on completion.

## [0.3.1] - 2026-04-26

### Fixed

- Wizard: input steps are accepted on state types that extend
  `Record<string, unknown>`.

## [0.3.0] - 2026-04-26

### Added

- Logger: `channel.show()` is throttled, and home directory paths are redacted from
  telemetry stack traces.
- WebView: CSP options to tighten `style-src` and `img-src`.
- Retry: `maxDelay` and `jitter` options.

### Changed

- **Breaking:** Wizard step types tightened and internal control flow cleaned up.
  The `WizardQuickPickStep` variants are now internal.

### Performance

- Tree view: `SimpleTreeDataProvider` is indexed for O(1) lookups.

### Fixed

- Storage: migrated values are persisted so migrations do not re-run, and rejections
  in the best-effort write-back are handled.
- WebView: template variables are substituted in a single pass.
- Status bar: `showStatusMessage` uses the id form of `createStatusBarItem`.
- Timing: the `logLevel` option is respected on the error path.
- Disposable: disposal continues after an error, and failures are aggregated.

## [0.2.2] - 2026-02-07

### Changed

- Development dependencies updated to latest versions.

## [0.2.1] - 2026-02-07

### Fixed

- Wizard: the promise resolves before disposal, fixing a race condition.

### Documentation

- Added a Code of Conduct and reworked the README for usability.

## [0.2.0] - 2026-02-04

### Changed

- **Breaking:** Logger switched from `LogOutputChannel` to `OutputChannel` to gain
  full control over log levels.

## [0.1.2] - 2026-02-04

Initial public release.

[Unreleased]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.10.1...HEAD
[7.10.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.10.0...v7.10.1
[7.10.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.9.0...v7.10.0
[7.9.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.8.0...v7.9.0
[7.8.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.7.0...v7.8.0
[7.7.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.6.0...v7.7.0
[7.6.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.5.1...v7.6.0
[7.5.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.5.0...v7.5.1
[7.5.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.4.0...v7.5.0
[7.4.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.3.0...v7.4.0
[7.3.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.2.0...v7.3.0
[7.2.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.1.0...v7.2.0
[7.1.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v7.0.0...v7.1.0
[7.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v6.1.0...v7.0.0
[6.1.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v6.0.0...v6.1.0
[6.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v5.0.0...v6.0.0
[5.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v4.1.1...v5.0.0
[4.1.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v4.1.0...v4.1.1
[4.1.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v4.0.1...v4.1.0
[4.0.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v4.0.0...v4.0.1
[4.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v3.0.0...v4.0.0
[3.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v3.0.0-alpha.3...v3.0.0
[3.0.0-alpha.3]: https://github.com/kkdev92/vscode-ext-kit/compare/v3.0.0-alpha.2...v3.0.0-alpha.3
[3.0.0-alpha.2]: https://github.com/kkdev92/vscode-ext-kit/compare/v3.0.0-alpha.1...v3.0.0-alpha.2
[3.0.0-alpha.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v2.1.0...v3.0.0-alpha.1
[2.1.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v1.1.0...v2.0.0
[1.1.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.5.0...v1.0.0
[0.5.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/kkdev92/vscode-ext-kit/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/kkdev92/vscode-ext-kit/releases/tag/v0.1.2
