# @kkdev92/vscode-ext-kit

[![npm version](https://img.shields.io/npm/v/@kkdev92/vscode-ext-kit)](https://www.npmjs.com/package/@kkdev92/vscode-ext-kit)
[![CI](https://github.com/kkdev92/vscode-ext-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/kkdev92/vscode-ext-kit/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-blue.svg)](https://www.typescriptlang.org/)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14048/badge)](https://www.bestpractices.dev/projects/14048)

An application framework for VS Code extensions. You declare what your extension
is made of; the framework validates that declaration before touching VS Code,
runs it, and tears it down through exactly one path.
_Built for extensions big enough that "what does this thing actually register?"
has stopped being obvious._

**Documentation:** <https://vscode-ext-kit.kkdev92.dev/> — the API reference,
the guide and the migration guide, rendered as one set from the version that is
`latest` on npm.

> **Status:** Active. `2.x` was a utility library with a different shape; it
> continues on `v2-maintenance`, so anything pinned to `^2.x` is unaffected by
> anything here. See [Coming from 2.x](#coming-from-2x). What each release
> changed is in the [CHANGELOG](CHANGELOG.md); the version badge above is the
> one that is current.

---

## Table of Contents

Before reporting a problem or working on this project, read the [project guide](https://github.com/kkdev92/vscode-ext-kit/blob/HEAD/PROJECT_GUIDE.md).

- [Features](#features)
- [Installation](#installation)
- [Project Setup](#project-setup)
- [Quick Start](#quick-start)
- [Why vscode-ext-kit](#why-vscode-ext-kit)
- [Usage](#usage)
- [Command Line](#command-line)
- [What Is Guaranteed](#what-is-guaranteed)
- [Known Limitations](#known-limitations)
- [How It Works](#how-it-works)
- [Coming from 2.x](#coming-from-2x)
- [Platform Requirements](#platform-requirements)
- [Troubleshooting](#troubleshooting)
- [Security and Privacy](#security-and-privacy)
- [Contributing](#contributing)
- [Support and Maintenance Policy](#support-and-maintenance-policy)
- [License](#license)
- [Acknowledgments](#acknowledgments)

---

## Features

- **Declare, Then Run**: Commands, services, settings, storage, secrets, watchers and views are data; compiling them produces an immutable plan — `describePlan` hands you that plan as JSON, to diff in a review or feed to a tool
- **Preflight Before VS Code**: Duplicate ids, a missing service, a dependency cycle, a captive dependency — all rejected at import time, before a single API call
- **One Cleanup Owner**: `deactivate` is the only teardown path; `context.subscriptions` gets one synchronous failsafe and nothing else
- **Every Unit of Work Is an Operation**: A command invocation, a watcher batch or a request from a webview's page arrives with an id, a logger, a combined `AbortSignal`, a progress session and a resource scope
- **A vscode-free Core**: Your real plan runs on fakes in a unit test, and the same code runs in the web extension host
- **Typed End to End**: Command arguments, settings, stored values and webview messages all carry their types to the call site
- **Zero Runtime Dependencies**: No Node built-ins, no polyfills, native ESM

---

## Installation

```bash
npm install @kkdev92/vscode-ext-kit
```

Subpaths, all ESM:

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

The last three are also on the root barrel. They have their own subpaths because
the root imports `vscode` and a webview bundle cannot.

---

## Project Setup

**A new extension.** Copy
[`examples/starter`](https://github.com/kkdev92/vscode-ext-kit/tree/main/examples/starter).
It is a small extension that runs as it is, with its types, its tests, its bundle
and F5 set up.

**An extension you already have.** Four settings decide whether it builds, loads
and can be tested:

| Where               | What                                                                                                                   | Without it                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tsconfig.json`     | `"module": "Preserve"`, or `Node20`, `NodeNext`, or `ESNext` with `"moduleResolution": "bundler"`                      | TS1479: under `Node16` and `Node18`, a file that becomes CommonJS cannot import an ES module                                                      |
| `tsconfig.json`     | `"node"` in `types`, from `@types/node` — or `ESNext.Disposable` and one of `DOM` and `WebWorker` in `lib`             | TS2304 and TS2550: the public types name `AbortSignal` and `Symbol.dispose`. With `skipLibCheck` there is no error, and `context.signal` is `any` |
| the bundler         | one CommonJS file with this package in it and `vscode` left out: `format: 'cjs'` and `external: ['vscode']` in esbuild | `No "exports" main defined in …` as VS Code activates the extension: the package is ESM only                                                      |
| `vitest.config.mts` | `vscodeExtKitVitestConfig`, merged into your own configuration                                                         | `Cannot find package 'vscode'`: it exists only inside VS Code, and this package imports it as you do                                              |

The starter has all four written out, and CI runs its tests and its bundle
against the packed package. The guide goes on from the last one, under
[Testing](docs/guide.md#testing).

---

## Quick Start

Two files. The first is your `extension.ts`:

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

The second is the module it names:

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

That is a complete extension: a service, two commands with typed arguments and
results, cancellation, and structured logging. Add `sample.countProjects` and
`sample.rebuild` to `contributes.commands` in your `package.json` and they appear
in the Command Palette.

Two things that are easy to miss. A service factory is synchronous on purpose —
asynchronous setup belongs in a hosted service, so resolving a service can never
deadlock. And a command's return value **and** its rejection both reach the
caller: the framework does not toast errors for you, because the Command Palette
already shows a dialog and a keybinding already warns. A context menu of the
Explorer or of an editor does neither, so a command that can fail there tells the
user itself, with `context.notify.error`.

See the **[Guide](docs/guide.md)** for settings, storage, secrets, hosted
services, watchers, editor commands, UI, views, testing and the escape hatch.
The package has it too, as `docs/guide.md`, for the version that is installed.

---

## Why vscode-ext-kit

A VS Code extension starts as one `activate()` function, and for a while that is
the right shape. Past a certain size it stops being one: registrations pile onto
`context.subscriptions`, half of them are pushed and half are forgotten, setup
order becomes load-bearing without anyone deciding that it should be, and the
answer to "what does this extension register?" is "read `activate()` and hope".

The usual next step is a folder of helper functions. That tidies the file
without changing the shape — the helpers still reach for `vscode` directly, so
none of it runs in a unit test, and the lifecycle is still whatever order the
calls happen to be in.

This package takes a different route. An extension is a **declaration**:
modules describe what exists, and the framework validates that description
before VS Code is touched, runs it, and unwinds it through one path.

- Mistakes that are knowable up front — a duplicate id, a missing service, a
  dependency cycle — fail at import, not on the day someone runs the command
- Nothing is disposed by hand, so nothing is forgotten
- Handlers receive their capabilities instead of importing them, which is what
  makes a real extension runnable in a test with no VS Code loaded
- There is one way in per ability, so there is no question of which of four
  functions to reach for

---

## Usage

Every ability is reached through a declaration or an injected token. Starting
from a `vscode` call instead, the guide has
[the lookup from each one to its entry here](docs/guide.md#coming-from-the-vs-code-api).

**A module declares:**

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

**A handler injects:**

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

Values you pass around: `ok` `err` `unwrap` `mapResult` and the `s.*` schema
builders; `FrameworkError` with `userError` / `validationError` / `classifyError`
/ `isCancellation`; `DisposableCollection` and `createScope`; `filterLogger`, for
a log-level setting of the extension's own; `checkRelativePath`, for a setting
that names a folder inside the workspace; `plainText`, for a message that holds
a file name or another program's error, which VS Code could draw as a link.

Full signatures live in the `.d.ts` files and the JSDoc on each export, and are
published at <https://vscode-ext-kit.kkdev92.dev/> alongside the guide and the
migration guide. `npm run docs:api` renders the same set locally under
`docs/api/` (TypeDoc); CI runs it with warnings as errors, so a broken link or a
type a public signature names but the package does not export cannot ship.

---

## Command Line

The package ships one command with three subcommands. `plan` and `manifest` read
the plan an extension compiles at import time, so what the extension registers can
be reviewed, diffed, drawn and checked against `package.json` without starting
VS Code. `l10n` reads the source, and compares its messages with their translations.

```bash
npx vscode-ext-kit plan ./out/extension.js                    # the plan as JSON
npx vscode-ext-kit plan ./out/extension.js --format mermaid   # modules, services and their edges
npx vscode-ext-kit plan ./out/extension.js --check            # exit 1 with every problem preflight found

npx vscode-ext-kit manifest ./out/extension.js                # every disagreement with package.json
npx vscode-ext-kit manifest ./out/extension.js --apply        # add what it is missing and src can supply

npx vscode-ext-kit l10n                                       # every message and key without a translation
npx vscode-ext-kit l10n --write                               # and write bundle.l10n.json from the source
```

`manifest` makes the comparison `assertManifestMatches` makes in a test, from
the command line, over commands, settings, views and restored panels; the checks
a test opts in to, such as keybindings, stay in the test. `--apply` adds what the
manifest is missing and the source can supply — commands and settings, with
placeholder titles and descriptions marked `TODO`, the activation event of a
restored panel, and the entry that hides from the Command Palette a command that
cannot run without an argument — and reports what a person has to decide: a view
without a container, a default the two sides disagree on, an entry only the
manifest has.

`l10n` compares the messages in `src`, or in the folders it is given, with
`bundle.l10n.<language>.json`, and the `%keys%` of `package.json` with
`package.nls.json` and its translations. It also reports a translation with other
placeholders than its message, one that nothing uses any more, and a file that
VS Code never reads. VS Code mentions these in its log at most, and the user gets
the English text, or the key itself.
[Translations](docs/guide.md#translations) in the guide shows the files, and how a
message has to be written to be found.

The entry module of `plan` and `manifest` is evaluated with a stand-in for `vscode`,
which only exists inside an extension host. That works because nothing in this package touches
VS Code before `activate` — and it means module-scope code in the extension
must not either, which the framework already asks for. Export the
`defineExtension` result as `app` (or name the export with `--export`); the
JSON is what `describePlan` returns. If the extension exposes an API, its
`exportDependencies` list the service tokens that `exports.create` receives.
Missing tokens fail preflight before any service starts. An asynchronous
factory keeps activation pending until it resolves. Rejection rolls back the
services that started.

When a command needs a standard service such as notifications, use
`context.notify` in its handler. Put dependencies shared by the commands
of one feature in that module's `uses` and use `inject` for dependencies
specific to a single handler. The plan shows the combined dependencies
for each command.

To find out why a command receives a service, run
`vscode-ext-kit plan dist/extension.js --explain sample.refresh`, replacing
the entry path and command ID with your own. The first level shows the
bindings on the handler. Indented lines follow service factories, expanding
each token once. Older bundles omit the `uses` and `inject` labels. The
trace covers declared dependencies only. It does not call factories or
record which services the handler actually reads.

---

## What Is Guaranteed

- A storage key, including a legacy name, belongs to one store per scope.
  A rename cannot claim another declared store's key. Global and workspace
  storage can still use the same names.

- `stop()` runs exactly once, and only after `start()` completed or failed
- Framework-owned resources unwind in reverse order, synchronous registrations first
- A failed activation rolls back everything the framework created
- A command's result and its rejection both reach the caller
- The plan is immutable: mutating a definition after compilation cannot change what runs
- Fakes and real adapters satisfy the same contract suite
- `activate` is single-use: a second call while starting or running joins the same start and resolves to the same value; after `deactivate` it rejects rather than rebuilding the application behind VS Code's back

---

## Known Limitations

Stated plainly, because a framework that is vague about its boundaries gets
trusted for things it cannot do.

- **Nothing unwinds on a crash**: If the extension host is killed, `deactivate` never runs — persist what matters when the operation that produced it completes, not during shutdown
- **The shutdown budget is shared and hard**: VS Code races _every_ extension's deactivation against 5 seconds and then exits; the framework's own budget (3 s by default) sits inside that, and past it pending work is abandoned rather than awaited — the `application.shutdownTimeout` diagnostic names what was still holding on
- **Rollback covers what the framework owns**: registrations, the services it created, resources placed in one of its scopes, started hosted services — it cannot un-write a file or un-send a request
- **Leak detection has the same boundary**: it sees what the framework tracks, and nothing else
- **Cancellation is cooperative**: aborting a signal asks a handler to stop; one that ignores its signal keeps running, and the framework cannot terminate it
- **The Test Host does not reproduce VS Code**: it renders no UI, interprets no contribution point, and does not substitute a direct `import "vscode"`
- **No log-level filtering, deliberately**: the framework writes to a `LogOutputChannel` and VS Code owns the level — per channel, persisted, in the Output panel. An extension cannot raise its own channel's level, so a `logLevel` setting of your own can only ever make the log quieter; `filterLogger` applies one to the loggers you hand out

---

## How It Works

```text
   defineModule(...)          pure data: no VS Code, no side effects
          |
          v
   compileApplication()       preflight: ids, service graph, scopes
          |
          v
   ApplicationPlan            immutable, deeply frozen
          |
          v
   ApplicationHost            state machine; start / stop exactly once
          |
          v
   capability ports  ------>  real adapters  |  fakes (Test Host)
```

The split at the bottom is the point: the plan above it never learns which side
it is running on, so the plan a test runs is the plan that ships.

Four ideas carry the whole design.

**A module is a value.** Its callback runs once, synchronously, with no side
effects, and produces a frozen description. Anything that needs to _happen_
happens later, in a hosted service or a handler.

**Preflight is not a linter.** It runs inside `defineExtension`, at module import
time, and refuses to produce a plan it cannot run.
At activation, runtime preflight also checks where modules execute. A
`workspace-node` module can run in a Codespace opened in a browser. A web
worker cannot load it, even on desktop. Custom environments can set
`HostEnvironment.runtime` to `node` or `webworker` independently of `uiKind`.

**Every unit of work is an operation.** A command invocation, a watcher batch, a
request from a webview's page: each gets an id, a logger, a combined
`AbortSignal`, a progress session and a resource scope that is disposed when the
work settles.

**Ownership is explicit.** The host owns registrations and declared UI; the
container owns singletons and disposes them in reverse creation order; an
operation owns what it resolved. `deactivate()` unwinds all of it, once.

---

## Coming from 2.x

2.x is a **utility library**: you call its helpers from your own `activate()`.
3.x is a **framework**: it owns activation and deactivation, and you hand it
modules. Everything 2.x could do, 3.x can do — the shapes changed, because there
is now one way in per ability rather than a standalone function _and_ a
declaration.

Three consequences worth knowing before you port:

- **You no longer push to `context.subscriptions`**: the host owns what it registered, and `deactivate` unwinds all of it
- **A capability arrives by injection, not by import**: that is what makes a handler runnable in a test with no VS Code loaded
- **Cancellation is a signal**: anything that took a `CancellationToken` takes an `AbortSignal`, and `context.signal` already combines the operation's own cancellation with the user's

Typed storage keeps 2.x's envelope format, so values written by a 2.x build are
read by a 3.x build, and the mock kit is unchanged.

The [CHANGELOG](CHANGELOG.md) carries the full old-to-new mapping, and
[Migrating from 2.x](docs/migration-from-2x.md) the order to do the work in:
inventory, classification, one module holding everything as raw registrations
first, then each entry turned into the declaration it is, and finally the Test
Host, the manifest check and an Extension Host lane.

---

## Platform Requirements

|                  |                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code          | `^1.146.0` — your extension's `engines.vscode` must be at least this; CI tests stable                                                               |
| Extension hosts  | desktop and web, both covered by CI                                                                                                                 |
| Node (to build)  | `>=22.12.0`                                                                                                                                         |
| Module format    | **ESM only** — `require()` of any subpath fails by design; bundle as extensions normally do                                                         |
| TypeScript types | `@types/node` — or, in `lib`, `ESNext.Disposable` (the public types name `Symbol.dispose`) and one of `DOM` / `WebWorker` (they name `AbortSignal`) |
| TypeScript       | 6.0.x is what this repo builds with; 7.x compiles the package in a non-blocking CI lane                                                             |

The floor and `@types/vscode` always name the same version: `vsce` refuses to
package an extension whose `@types/vscode` outruns its `engines.vscode`, and
raising only the types would let code compile against an API the declared floor
does not have. The floor rises when this package starts using an API that older
versions lack — not whenever new types are published, which often happens with
the stable API unchanged. Such a raise ships in a minor release whose changelog
entry opens with it; when you take it, raise your extension's `engines.vscode`
and `@types/vscode` to at least the new floor. Nothing else compares your range
with this one — npm reads only the `node` and `npm` engines of a dependency — so
pass `engines: true` to `assertManifestMatches` and a test fails until you have
raised it. VS Code updates itself, and CI runs both extension hosts against the
current stable on every change and once a week, so treat the floor as a
declaration rather than a tested target.
`scripts/verify-package.mjs` checks both ways to have those types against the
packed `.d.ts` files on every CI run, so that row is verified rather than
remembered.

---

## Troubleshooting

- **TS1479 where you import this package**: `module` is `Node16` or `Node18` in your `tsconfig.json` — see [Project Setup](#project-setup)
- **`No "exports" main defined in …`, `ERR_PACKAGE_PATH_NOT_EXPORTED` or `ERR_REQUIRE_ESM`**: the package is ESM only, by design; bundle your extension with esbuild/webpack/rollup, which is what VS Code extensions normally do anyway
- **`Symbol.dispose` or `AbortSignal` is not defined in the types**: add `@types/node`, with `"node"` in `types` — see [Project Setup](#project-setup) for the way without it
- **An error at import time, before anything ran**: that is preflight, and it is working; the message names the duplicate id, the missing service or the cycle, and `problems` on the error carries each one as a code a script can act on
- **A command is greyed out in the Command Palette**: that is `enablement` / `commandPalette` `when` in your `package.json`, not something this package controls
- **The extension does nothing in the Agents window**: VS Code starts an extension that has code there only when its `package.json` declares it — see [The Agents window](docs/guide.md#the-agents-window) in the guide
- **A text editor command's result is `undefined`**: VS Code runs those handlers fire-and-forget and discards what they return; use `module.commands.handle` with `Editors.active` when the caller needs the result
- **`Cannot find package 'vscode'` in tests**: merge `vscodeExtKitVitestConfig` into your Vitest configuration — see [Testing](docs/guide.md#testing) in the guide. Mocking `vscode` in the test file does not reach this package

---

## Security and Privacy

- **No Telemetry**: the package collects no usage data and makes no network requests
- **No Credentials of Its Own**: it holds none, and reads none
- **Secrets Stay Out of Diagnostics**: a secret's value never reaches a log, a diagnostic or an error message — a schema failure reports the key, the vendor and an issue count, never a message, a path or a value
- **Webview Messages Are Untrusted Input**: envelopes are validated before they touch state, a `defineWebviewProtocol` checks what is in them before a handler sees it, and the CSP helper puts a nonce in `script-src` rather than the webview's own source
- **Untrusted Workspaces**: a module declares what it requires, and runtime preflight refuses to activate a module whose requirements this host does not meet; `Workspace` says whether the workspace is trusted now, and tells an extension that is already running when it becomes so

For vulnerability reporting, see [SECURITY.md](SECURITY.md).

---

## Contributing

Start with the [project guide](https://github.com/kkdev92/vscode-ext-kit/blob/HEAD/PROJECT_GUIDE.md) for development and verification. To submit an issue or pull request, see the [shared contribution guidelines](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md).

---

## Support and Maintenance Policy

For a bug report, follow the [reporting instructions](https://github.com/kkdev92/vscode-ext-kit/blob/HEAD/PROJECT_GUIDE.md#reporting-a-problem).

This is a personal project maintained in spare time. It is active, but support
is best-effort: I'll do my best to review issues and PRs, and releases may be a
bit slow sometimes — thank you for your patience.

A fresh `npm install` gets the current release. `2.x` continues on
`v2-maintenance` and still takes bug fixes; anything pinned to `^2.x` resolves
there and is unaffected. Breaking changes are listed in the
[CHANGELOG](CHANGELOG.md).

Security-related reports should follow [SECURITY.md](SECURITY.md).
Really appreciate you using it 💛

---

## License

[MIT](LICENSE)

---

## Acknowledgments

- Built on the [VS Code Extension API](https://code.visualstudio.com/api); this
  is a third-party project, not affiliated with or endorsed by Microsoft
- Validation follows [Standard Schema](https://standardschema.dev/), so Zod,
  Valibot, ArkType and friends work without an adapter
- Tested with [Vitest](https://vitest.dev/),
  [`@vscode/test-electron`](https://github.com/microsoft/vscode-test) and
  [`@vscode/test-web`](https://github.com/microsoft/vscode-test-web)
