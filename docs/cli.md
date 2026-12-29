# Run the command-line tools

[Guides](index.md) · [Starter](../examples/starter/README.md)

## Command Line

Run these commands from a trusted extension project with the kit installed.
Both `plan` and `manifest` **execute the entry module at import time** with
a stand-in for `vscode`. Top-level code can have side effects.

### Inspect a build

In the [Notes starter](../examples/starter/README.md), run `npm run compile`
first. For another project, replace `dist/extension.js` with its built entry
point and `notes.add` with a command ID from that project.

```bash
npx vscode-ext-kit plan dist/extension.js
npx vscode-ext-kit plan dist/extension.js --format mermaid
npx vscode-ext-kit plan dist/extension.js --check
npx vscode-ext-kit plan dist/extension.js --explain notes.add
npx vscode-ext-kit manifest dist/extension.js
```

The first two commands print the plan as JSON or Mermaid. `--check` validates
the plan, and `--explain` traces the declared dependencies of one command.
`manifest` compares the plan to the extension's `package.json`.
To check localization, run `npx vscode-ext-kit l10n` in a project with translations.
Exit code 1 indicates a failed check, and 2 indicates a usage or loading error.

### Apply changes

The following commands write files. Review your working tree first, run only
the command you need and inspect the diff afterward. `--apply` modifies
`package.json` and `--write` regenerates the base `bundle.l10n.json`.

```bash
npx vscode-ext-kit manifest dist/extension.js --apply
npx vscode-ext-kit l10n --write
```

The manifest check covers commands, settings, views and restored panels.
Optional checks such as keybindings still belong in the
[manifest test](guide.md#keeping-packagejson-honest). `--apply` can add commands
and settings with `TODO` placeholders, activation events for restored panels
and entries that hide commands requiring arguments from the Command Palette.
It reports missing views, conflicting defaults and entries present only in the
manifest for manual review.

`l10n` compares source messages with `bundle.l10n.<language>.json` files
and checks the manifest's `%keys%` against `package.nls.json` and its translations.
It reports mismatched placeholders, unused messages and files VS Code cannot
load. See [Translations](guide.md#translations) for the directory structure
and the message formats the CLI recognizes.

### Read the plan

Keep VS Code calls inside activation and handlers. Export the `defineExtension`
result as `app`, or name the export with `--export`. The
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

In the `--explain` output, the first level shows the
bindings on the handler. Indented lines follow service factories, expanding
each token once. Older bundles omit the `uses` and `inject` labels. The
trace covers declared dependencies only. It does not call factories or
record which services the handler actually reads.
