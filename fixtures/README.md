# fixtures

Two throwaway extensions that exist only to run this framework inside a real
VS Code and report what happened. **Neither is published, and neither ships in
the npm package** — `files` in the root `package.json` does not name this folder,
so an installed copy of the kit contains none of it.

They are committed rather than kept locally because CI runs them from a clean
checkout. Remove the directory and two jobs fail immediately.

## Why they exist

Everything under `tests/` runs against fakes and a stand-in for the `vscode`
module. That proves the wiring is what we think it is; it cannot prove VS Code
agrees. **A fake is written by the same person who wrote the assumption it
encodes, so the two agree by construction.**

That is not hypothetical here. `registerTextEditorCommand` turned out to
discard whatever the handler returns and to log a rejection rather than
propagate it — while the framework's fake awaited the handler and propagated
both. Every unit test passed. Only a real host showed the difference.

So the rule: when a behaviour depends on what VS Code does _with_ what the
framework hands it, rather than on what it hands back, it belongs here.

## The two lanes

### `extension-host/` — desktop

```bash
npm run test:eh                    # from the repository root
VSCODE_VERSION=1.146.0 npm run test:eh
VSCODE_EXT_KIT_CLIPBOARD=1 npm run test:eh   # also drives the system clipboard
```

Launches a real VS Code (Electron), activates the fixture, invokes a command,
and shuts down. The fixture writes ordered markers to a scratch file — one per
lifecycle event, `activate:start` through `deactivate:end` — and `run-test.mjs`
asserts the ordering afterwards.

What it settles, and nothing else can:

- **`context.subscriptions` is disposed while `deactivate()` is still
  pending**, not after it resolves. This contradicts what the API's shape
  suggests, and it is the reason `beginStop()` has to be idempotent and
  state-guarded rather than relying on ordering. The whole single-cleanup-owner
  design rests on this measurement.
- A hosted service starts before activation completes and stops between the
  start and end of deactivation.
- Cleanup runs **exactly once** even though the failsafe fires mid-shutdown.
- A command's return value survives the extension-host boundary.
- **A webview view is not re-resolved by ordinary hide/show.** Reading VS
  Code's source suggests a view is rebuilt whenever it becomes visible, and the
  framework gives each resolve its own RPC channel on that basis. Measured on
  1.132.0 desktop, neither closing the sidebar nor switching view containers
  ends the incarnation: the same webview comes back and the provider is asked
  once. The per-incarnation teardown is therefore for the paths that retire the
  pane, not for hide/show — and this lane reports which of the two a given
  version does, failing only if a second incarnation appears while the first
  one's channel is still open.
- **What a tree view does when the extension drives it.** Going to a row the
  view has not shown yet needs the row's parent, and fails without it. Going to a
  row selects it, and a view that was hidden opens again without a row being
  named.
- **What becomes of a message to a page that has not loaded yet.** Those sent
  right after the HTML are kept, and reach the page in order once it listens. An
  extension can fill in a page without waiting for a word of it.
- **Where a panel is, and when VS Code knows.** A panel opened beside an editor
  has no column at first. A title given later is the one on the tab. Once the
  panel is closed, bringing it back is what fails.
- **What a picker does with a highlight and with ticks that it is given.** A step of
  a wizard that is shown again is given both after its rows. An Enter then answers
  with the row and the ticks that the step was left with, which is what says that
  VS Code took them.
- **What is left of a webview view that is hidden.** Its content stays, but its
  page is unloaded: a message sent meanwhile is not delivered, and the page is
  loaded anew when the view is back. A view whose `when` clause turns false is
  taken apart, and the next content is handed the state the page had saved.
- **The order VS Code reports editor and document events in**, which is what
  the editor fake fires. Edits applied together are one change with its spans
  last in the document first; a document turning unsaved, or saved, is a change
  that carries no text; a change of language is the same document closing and
  then opening; a selection set from code is reported once the call has
  returned; and a channel of the Output panel is a document that changes with
  every line written to it. Whether a move between two editors passes through
  no editor is recorded rather than required, because the workbench decides it.
- **Which keys VS Code names for a change to the configuration**, which is
  what a settings change answers about one key from. A key written on its own
  is named, and a key that shares its prefix is not. A key written for one
  language is a change under a scope only where what it reads moved. A section
  written in a settings file as one object is read key by key and named as the
  section, with none of its keys, so a change that names no key counts for all
  of them. Measured on 1.150.0, two keys that share a prefix and change at
  once, the longer first, leave the shorter one unnamed; the lane records which
  of them VS Code named rather than requiring either answer.
- **A change VS Code does not attribute to the section.** A key of the section
  is written in one change with a key of another section whose name is the
  section's with more characters on the end, that one listed first. Measured on
  1.150.0, VS Code then answers no when asked whether the change affects the
  section, and yes when asked about the key. The lane requires the change to
  reach a listener, a watch on the key and the cached read all the same, and
  records what VS Code answered for the section.
- **Which tab a shown document gets**, which is VS Code's answer to what the
  Editors service passed on. A document shown as a preview gets a preview tab,
  and one shown to stay gets a tab that stays. What VS Code does with a
  document that has unsaved changes is recorded rather than required. Measured
  on 1.150.0, a new document that starts with text gets a tab that stays even
  when a preview is asked for, and one that is loaded and never shown has an
  editor about half a second later; a new document that starts empty has none.
- **That the log an extension opens is the one it writes to.** The framework
  creates the channel, so the lane writes a line, opens the log through the
  `LogChannel` service and looks for that line on screen.

It also prints a runtime probe — Node version, `AbortSignal.any`,
`Symbol.dispose`, `DisposableStack` — which is where the `lib` settings are
checked against what the host actually provides.

The system clipboard belongs to whoever started the run, so the lane leaves it
alone. With `VSCODE_EXT_KIT_CLIPBOARD=1` it writes through the `Clipboard`
service, checks that the service and VS Code each read back what the other
wrote, and puts back the text that was there. Anything on the clipboard that is
not text is lost, which is why this is asked for rather than done; CI leaves it
unset.

CI runs **stable only**. VS Code updates itself, so an extension published today
runs on current stable; pinning effort to an older build spends it on a
configuration almost nobody is in. `xvfb-run` is needed on Linux either way,
because VS Code is an Electron app and wants a display.

### `web-extension/` — browser / worker

```bash
npm run test:web
```

Runs the framework in a headless Chromium worker via `@vscode/test-web`. The
worker has no `node:` builtins at all, so this is the lane that catches one
sneaking into the dependency graph — its `tsconfig.json` deliberately sets
`types: ["vscode"]` with no `"node"`, so such an import fails the typecheck
before it ever reaches a browser.

An uncaught error inside the worker rejects the run, so reaching the end is the
pass condition. It prints the same runtime probe with `uiKind: 'web'`. Note the
probe **records** what this browser offers; the framework must not depend on any
of it, because the engine is whichever browser the user happens to have.

## Why each has its own `package.json`

VS Code loads an extension by reading a manifest, so anything it activates needs
one. These are the smallest manifests that will activate: a name, an engine
range, an entry point and a single probe command.

This is **not** an npm workspace. The manifests are never installed, never
published (`private: true`, publisher `ext-kit-fixtures`), and their versions
are `0.0.0` because nothing reads them.

## Layout

```
extension-host/
  package.json        the manifest VS Code reads
  tsconfig.json       typechecked by `npm run typecheck`
  build.mjs           bundles to CJS with `vscode` external, as a real extension ships
  run-test.mjs        launches VS Code, then asserts the marker ordering
  src/extension.ts    activate/deactivate, writing a marker at each step
  src/markers.ts      appends to the file the driver reads
  src/test/index.ts   runs inside the host; VS Code's `extensionTestsPath` entry

web-extension/        the same shape, bundled for the browser
```

`out/` is build output and `.vscode-test*/` holds the downloaded VS Code; both
are gitignored. A cached download makes the desktop lane runnable offline.

## Adding a case

Prefer a unit test. Come here only when the answer depends on VS Code itself —
and when you do, assert the observable fact rather than what you believe the API
promises. The point of this directory is to find out where those two differ.
