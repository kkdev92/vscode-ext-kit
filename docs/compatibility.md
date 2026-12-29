# Check a build or activation error

[Guides](index.md) · [Starter](../examples/starter/README.md)

## Platform Requirements

Check the [version requirements in the README](../README.md#platform-requirements)
against the package you installed. Keep `engines.vscode` and `@types/vscode`
aligned when you raise your minimum version. Use `engines: true` with
`assertManifestMatches` to catch a lower minimum in your manifest.

The kit ships as ESM. Bundle it into the extension and leave `vscode` external.
The [setup table](guide.md#existing-projects) lists the required compiler types.
CI tests both desktop and web hosts on stable VS Code. The minimum supported
version comes from the package manifest. CI also builds with TypeScript 6
and runs a separate non-blocking TypeScript 7 check.

## Troubleshooting

- **TS1479 where you import this package**: `module` is `Node16` or `Node18` in your `tsconfig.json` — see [Project Setup](guide.md#existing-projects)
- **`No "exports" main defined in …`, `ERR_PACKAGE_PATH_NOT_EXPORTED` or `ERR_REQUIRE_ESM`**: the package is ESM only, by design; bundle your extension with esbuild/webpack/rollup, which is what VS Code extensions normally do anyway
- **`Symbol.dispose` or `AbortSignal` is not defined in the types**: add `@types/node`, with `"node"` in `types` — see [Project Setup](guide.md#existing-projects) for the way without it
- **An error at import time, before anything ran**: that is preflight, and it is working; the message names the duplicate id, the missing service or the cycle, and `problems` on the error carries each one as a code a script can act on
- **A command is greyed out in the Command Palette**: that is `enablement` / `commandPalette` `when` in your `package.json`, not something this package controls
- **The extension does nothing in the Agents window**: VS Code starts an extension that has code there only when its `package.json` declares it — see [The Agents window](guide.md#the-agents-window) in the guide
- **A text editor command's result is `undefined`**: VS Code runs those handlers fire-and-forget and discards what they return; use `module.commands.handle` with `Editors.active` when the caller needs the result
- **`Cannot find package 'vscode'` in tests**: merge `vscodeExtKitVitestConfig` into your Vitest configuration — see [Testing](guide.md#testing) in the guide. Mocking `vscode` in the test file does not reach this package

---

## Security and Privacy

- **No Telemetry**: the package collects no usage data and makes no network requests
- **No Credentials of Its Own**: it holds none, and reads none
- **Secrets Stay Out of Diagnostics**: a secret's value never reaches a log, a diagnostic or an error message — a schema failure reports the key, the vendor and an issue count, never a message, a path or a value
- **Webview Messages Are Untrusted Input**: envelopes are validated before they touch state, a `defineWebviewProtocol` checks what is in them before a handler sees it, and the CSP helper puts a nonce in `script-src` rather than the webview's own source
- **Untrusted Workspaces**: a module declares what it requires, and runtime preflight refuses to activate a module whose requirements this host does not meet; `Workspace` says whether the workspace is trusted now, and tells an extension that is already running when it becomes so

For vulnerability reporting, see [SECURITY.md](../SECURITY.md).
