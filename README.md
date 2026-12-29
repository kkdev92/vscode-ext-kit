# @kkdev92/vscode-ext-kit

**Build a VS Code extension you can test without opening VS Code.**

<a name="features"></a><a name="why-vscode-ext-kit"></a>

Declare commands, services and views in modules. The kit catches duplicate IDs
and missing services at import time, then manages activation and cleanup.
Test the same modules with simulated input, storage and views.

[![npm version](https://img.shields.io/npm/v/@kkdev92/vscode-ext-kit)](https://www.npmjs.com/package/@kkdev92/vscode-ext-kit)
[![CI](https://github.com/kkdev92/vscode-ext-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/kkdev92/vscode-ext-kit/actions)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14048/badge)](https://www.bestpractices.dev/projects/14048)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

<a name="table-of-contents"></a>

[Run the starter](https://github.com/kkdev92/vscode-ext-kit/tree/main/examples/starter) · [Add to an existing extension](#project-setup) · [Migrate from 2.x](#coming-from-2x) · [Documentation](https://vscode-ext-kit.kkdev92.dev/)

## Quick Start

The starter adds a Notes view to the Explorer. Check the [requirements](#platform-requirements)
first. From an empty folder, copy the starter, including its hidden `.vscode`
folder, and run the tests. These commands use Bash.

```bash
git clone --depth 1 https://github.com/kkdev92/vscode-ext-kit.git
cp -r vscode-ext-kit/examples/starter my-extension
cd my-extension
npm install
npm test
```

In PowerShell, replace the `cp` line with
`Copy-Item -Recurse -LiteralPath vscode-ext-kit/examples/starter -Destination my-extension`.

Open `my-extension` in desktop VS Code and press **F5**. In the new window,
expand **Notes** in the Explorer and choose **Add Note**. Enter `Water the plants`
and press Enter. Hover over the new note, click its trash icon and confirm
**Remove**. The view should be empty again.

![Adding a note to the Explorer and removing it in the starter extension](https://raw.githubusercontent.com/kkdev92/vscode-ext-kit/main/docs/images/notes-starter.gif)

<a name="how-it-works"></a><a name="usage"></a>

### What VS Code loads

This is the [starter entry point](https://github.com/kkdev92/vscode-ext-kit/blob/main/examples/starter/src/extension.ts).
The Notes module declares the view, its storage and its commands.

<!-- sample: examples/starter/src/extension.ts -->

```ts
import { defineExtension } from '@kkdev92/vscode-ext-kit';

import { notesModule } from './notes.js';

// Exported for the tests, which run this same declaration without VS Code.
export const app = defineExtension({ name: 'Notes', modules: [notesModule] });

export const activate = app.activate;
export const deactivate = app.deactivate;
```

### What the tests run

The [Notes test](https://github.com/kkdev92/vscode-ext-kit/blob/main/examples/starter/tests/notes.test.ts)
passes `app.plan` to `createTestHost`. It answers the input box, runs
the add command and reads the items in the view. The test checks the order
of two notes without loading a VS Code window.

![The Notes test and its passing result in the starter project](https://raw.githubusercontent.com/kkdev92/vscode-ext-kit/main/docs/images/notes-test.png)

A [second test](https://github.com/kkdev92/vscode-ext-kit/blob/main/examples/starter/tests/manifest.test.ts)
compares the manifest to the commands, settings and views the extension registers.

<a name="what-is-guaranteed"></a><a name="known-limitations"></a>

The Test Host checks behavior without rendering the UI. Use the real extension
host to verify menus, views and keyboard shortcuts. See the
[lifecycle guarantees and limits](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/design.md).

<a name="installation"></a>

## Project Setup

To use the kit in an existing extension, install the package.

```bash
npm install "@kkdev92/vscode-ext-kit"
```

1. Start with [one module and two typed commands](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#commands-and-services).
2. Include the kit in your bundle and leave `vscode` external. The starter
   produces a single CommonJS file from ESM sources.
3. If you use Vitest, merge the [starter configuration](https://github.com/kkdev92/vscode-ext-kit/blob/main/examples/starter/vitest.config.mts)
   so that imports of `vscode` resolve in tests.
4. Compare your manifest with the declared plan and run the extension in a real host.

Check the [setup table](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#existing-projects) for module resolution,
library types and bundler errors.

## Platform Requirements

| Component | Requirement |
| --- | --- |
| VS Code | `^1.146.0` or a compatible higher floor in your extension |
| Node.js for builds | `>=22.12.0` |
| Package | ESM only |
| Extension hosts | Desktop and web |

Keep `@types/vscode` aligned with `engines.vscode`. Include `@types/node` or the
library declarations for `Symbol.dispose` and `AbortSignal`.

<a name="command-line"></a><a name="troubleshooting"></a>

## Find an example

[Task index](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/index.md) · [Command-line tools](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/cli.md) · [Troubleshooting](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/compatibility.md#troubleshooting)

| Task | Guide |
| --- | --- |
| Translate a familiar VS Code call | [API map](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#coming-from-the-vs-code-api) |
| Build an editor command | [Text editor commands](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#text-editor-commands) |
| Keep a long-running task cancellable | [Hosted services](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#hosted-services-and-file-watchers) |
| Add a view | [Trees and webviews](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#views-trees-and-webviews) |
| Test an extension | [Testing](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#testing) |
| Check command IDs | [Manifest checks](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/guide.md#keeping-packagejson-honest) |

The [documentation site](https://vscode-ext-kit.kkdev92.dev/) follows npm's
`latest` tag. For the version installed in your project, open `docs/guide.md`
in the package.

## Coming from 2.x

Projects pinned to 2.x can stay on [the maintenance branch](https://github.com/kkdev92/vscode-ext-kit/tree/v2-maintenance).
When you migrate, move registrations into modules in stages. The host owns
disposal and commands receive cancellation through `AbortSignal`.
Follow the [migration guide](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/migration-from-2x.md).

## Extensions using the kit

[PlantUML Local](https://github.com/kkdev92/plantuml-local) · [ClipShot](https://github.com/kkdev92/clipshot) · [Quick Utils](https://github.com/kkdev92/quick-utils)

<a name="contributing"></a><a name="support-and-maintenance-policy"></a>

## Help and contributions

<a name="security-and-privacy"></a>

[Security and privacy](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/compatibility.md#security-and-privacy) covers workspace trust, webview messages and secret handling.

Read the [project guide](https://github.com/kkdev92/vscode-ext-kit/blob/main/PROJECT_GUIDE.md) before opening an issue or working on a change.
It covers [bug reports](https://github.com/kkdev92/vscode-ext-kit/blob/main/PROJECT_GUIDE.md#reporting-a-problem), [development](https://github.com/kkdev92/vscode-ext-kit/blob/main/PROJECT_GUIDE.md#development-instructions) and [verification](https://github.com/kkdev92/vscode-ext-kit/blob/main/PROJECT_GUIDE.md#verifying-a-change).
Report vulnerabilities [privately](https://github.com/kkdev92/vscode-ext-kit/blob/main/SECURITY.md).

[Changes](https://github.com/kkdev92/vscode-ext-kit/blob/main/CHANGELOG.md) · [Contributing](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md) · [Best-effort support](https://github.com/kkdev92/.github/blob/main/SUPPORT.md)

## License

[MIT](https://github.com/kkdev92/vscode-ext-kit/blob/main/LICENSE). This independent project is unaffiliated with Microsoft.

## Acknowledgments

Built on the [VS Code API](https://code.visualstudio.com/api) and [Standard Schema](https://standardschema.dev/).
Tested with [Vitest](https://vitest.dev/), [@vscode/test-electron](https://github.com/microsoft/vscode-test)
and [@vscode/test-web](https://github.com/microsoft/vscode-test-web).
