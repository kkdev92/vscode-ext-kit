# Import paths and capabilities

[Guides](index.md) · [Starter](../examples/starter/README.md)

Choose an ESM import path for the extension host, tests or browser code.

| Import                                          | What It Is                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| `@kkdev92/vscode-ext-kit`                       | the framework and the capability APIs                                               |
| `@kkdev92/vscode-ext-kit/testing`               | Test Host, one fake per capability, and the `vscode` mock kit                       |
| `@kkdev92/vscode-ext-kit/testing/vitest`        | a `vscode` stand-in for Vitest's `resolve.alias` (needs the optional `vitest` peer) |
| `@kkdev92/vscode-ext-kit/testing/vitest-config` | the matching Vitest config to merge                                                 |
| `@kkdev92/vscode-ext-kit/webview-client`        | the browser side of the typed webview RPC                                           |
| `@kkdev92/vscode-ext-kit/timing`                | `debounce` `throttle` `withTimeout` `withTiming` `measureTime`                      |
| `@kkdev92/vscode-ext-kit/retry`                 | retry with backoff, jitter and a per-attempt `AbortSignal`                          |
| `@kkdev92/vscode-ext-kit/format`                | `Intl` date/number/relative-time/plural formatting                                  |

Use the dedicated timing, retry or formatting subpath in webview code.
The root import also exposes these utilities, but it loads `vscode`,
which is unavailable inside a webview.

## Usage

To translate a familiar `vscode` call, start with the
[API map](guide.md#coming-from-the-vs-code-api).

**Module declarations**

| Declaration                                          | Registers                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------- |
| `module.commands.handle` / `.handleTextEditor`       | a command; the second hands the handler an `ActiveEditor`       |
| `module.services.singleton` / `.transient`           | a service, against a `serviceToken`                             |
| `module.hostedServices.add` / `.background`          | long-lived work with a lifecycle                                |
| `module.settings.add`                                | a `defineSettings` group                                        |
| `module.storage.add` / `module.secrets.add`          | a `defineStorage` / `defineSecret`                              |
| `module.fileWatchers.add`                            | a debounced, batched watcher                                    |
| `module.editorWatchers.add`                          | the same for editors and documents: focus, selection, changes   |
| `module.statusBar.add` / `module.languageStatus.add` | a declared UI item                                              |
| `module.treeViews.add`                               | a tree view, or a `defineTreeView` whose token drives it        |
| `module.webviews.addView` / `.restorePanel`          | a webview view (or a `defineWebviewView`), or a panel restorer  |
| `module.raw.register`                                | any VS Code API with no model here, still owned and rolled back |

**Services available to handlers**

| Token                       | Gives You                                                                 |
| --------------------------- | ------------------------------------------------------------------------- |
| `Notifications`             | `info` `warn` `error` `confirm`                                           |
| `QuickInput`                | `one` `many` `text` `wizard`                                              |
| `Editors`                   | the active editor, the open documents, their events, and cross-file edits |
| `Localization`              | `t` `plural` `number` `date` `relativeTime`, in the host's language       |
| `Commands`                  | invoking a command, this extension's or the platform's                    |
| `Webviews`                  | `openPanel`, which returns the panel to rename, reveal and watch          |
| `Secrets`                   | secrets the _user_ names: `get` `set` `delete` `keys`                     |
| `StatusBar`                 | `flash` — a short-lived message with no item of its own                   |
| `FileWatchers`              | `watch`, for a glob known only at runtime                                 |
| `Workspace`                 | the open folders, a resource's folder and path, trust, the Agents window  |
| `Clipboard`                 | `readText` `writeText` — the system clipboard, as text                    |
| `Operations`                | `run`, for work that did not start in a handler                           |
| `Log`                       | a logger for a service, which has no operation to borrow one from         |
| `LogChannel`                | `show` — opens the extension's log in the Output panel                    |
| a definition's own `.token` | the settings accessor, typed storage, secret or UI controller it declared |

`notify`, `ask`, `l10n`, `editors`, `commands` and `status` are on every
handler's `context` without being declared — they resolve the same tokens an
`inject` would. `context` also carries `id`, `logger`, `signal`, `progress`
(`run` and weighted `steps`), `resources` and `services`.

Cursor operations such as `editors.active?.insertAtCursor(text)` follow the
active end of the selection in either direction. Custom editor adapters can
expose that position through `ActiveTextEditor.cursor`.

Other exported helpers include the following.

- Results and validation — `ok`, `err`, `unwrap`, `mapResult` and the `s.*` schema builders.
- Error handling — `FrameworkError`, `userError`, `validationError`, `classifyError` and `isCancellation`.
- Lifetimes and logging — `DisposableCollection`, `createScope` and `filterLogger`.
- User input — `checkRelativePath` checks a path within the workspace and `plainText` keeps file names and error text from rendering as links.

Full signatures live in the `.d.ts` files and the JSDoc on each export, and are
published at <https://vscode-ext-kit.kkdev92.dev/> alongside the guide and the
migration guide. `npm run docs:api` renders the same set locally under
`docs/api/` (TypeDoc); CI treats TypeDoc warnings as errors. Check external links and GitHub-only
guides separately.
