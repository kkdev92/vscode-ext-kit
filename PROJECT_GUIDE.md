# VS Code Ext Kit project guide

Before taking action, read the section for your task. Return here if the task changes.

[Report a problem](#reporting-a-problem) · [Develop](#development-instructions) · [Verify a change](#verifying-a-change) · [Edit documentation](#editing-documentation) · [Report privately](#security-and-private-reports)

## Reporting a problem

Include the package version from `npm ls @kkdev92/vscode-ext-kit`, VS Code and Node.js versions, OS, extension host, and a minimal TypeScript example where possible.

Say whether the module fails during import (preflight), activation, or runtime. A failing Test Host example can show the difference. When proposing an API, explain what the existing public entry point cannot express.

## Working on the project

Check the branch guidance before changing an API. The current development line and `v2-maintenance` have separate compatibility requirements. Setup and verification details appear below.

## Verifying a change

Use the rows that apply to your change when preparing a merge candidate.

| Change | What to check |
| --- | --- |
| Framework, mocks or public API | Run `npm run quality`. For extension host changes, use the desktop fixture and `npm run test:eh` or the web fixture and `npm run test:web` in the applicable CI job. These host checks run separately from `npm run quality`. |
| Package exports, dependencies or bundled files | Run `npm run verify:package` and check that a consumer can import the affected entry point. |

See the [shared contribution guidelines](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md) for the two pull request options.

## Editing documentation

Keep the starter and its tests in sync. Move a marked TypeScript sample together with its source marker. Check the three pages in `tests/readme-samples.test.ts` as a set. Link new reference material through the [task index](https://github.com/kkdev92/vscode-ext-kit/blob/main/docs/index.md).

Keep the VS Code and Node.js ranges in the README aligned with `package.json`.
Preserve the guide's `Coming from the VS Code API` heading and lookup table,
which `tests/guide-lookup.test.ts` checks. Run `npm run quality` and
`npm run verify:package` for changes to the shipped guide. The task index and
the other GitHub-only reference pages are outside the npm package and the
TypeDoc document list. Check their links separately.

## Development instructions

The following development and verification requirements apply when preparing product changes for merge. Reference implementations only need a short description of the idea.

## Two branches, two codebases

- **v3** (`main`) — the extension _application framework_: 3.0.0 and every major since.
  This is what you are looking at.
- **v2** (`v2-maintenance`) — the `2.x` utility library. It still takes bug
  fixes, published under the `maintenance-2x` dist-tag; npm's `latest` has been
  the v3 line since 3.0.0. It is not present on the v3 line; recover a file with
  `git checkout v2-maintenance -- <path>`.

A change belongs on one line or the other. A v2 bug fix does not port to v3 by
copying the file: v3's shape is different.

## Setup

Node `>=22.12.0` (CI publishes with 26), npm 10+, git.

```bash
git clone https://github.com/kkdev92/vscode-ext-kit.git
cd vscode-ext-kit
npm install
npm run hooks     # optional: installs the pre-commit hook
npm run quality
```

`hooks` is a separate step rather than `prepare` on purpose. npm lists a
dependency's `prepare` script among the ones it wants permission to run, so
leaving it there put "vscode-ext-kit wants to run husky" in front of every
consumer installing the package — for a hook that only means anything in this
repo.

## Commands

```bash
npm run build             # tsc -b tsconfig.build.json (framework + mock kit)
npm run typecheck         # build, then src+tests, the README samples and both fixtures
npm test                  # vitest run
npm run test:coverage     # the same suite, with the coverage gate
npm run lint              # type-aware ESLint over src, tests and fixtures, --max-warnings 0
npm run format            # prettier
npm run knip              # dead code
npm run docs:api          # TypeDoc into docs/api; warnings are errors
npm run verify:package    # pack, install into a throwaway consumer, import every subpath, run the starter
npm run test:eh           # the desktop fixture in a real VS Code Extension Host (downloads VS Code)
npm run test:web          # the web fixture in VS Code for the Web, in a headless browser
npm run check:vscode-api  # has the stable VS Code API moved past engines.vscode? (network)
npm run quality           # format:check + typecheck + lint + test:coverage + knip + docs:api — the gate CI runs
```

`tsc -b --noEmit` does not work (TS6310: project references need `composite`, and
`--noEmit` propagates through the graph). That is why `typecheck` builds and then
type-checks separately.

## Layout

`src/` is four layers, and the boundaries are enforced by
`tests/import-graph.test.ts` rather than by convention:

```
src/
  foundation/     the v3 architecture core: plan, host, scopes, services,
                  modules, operations, settings, capability ports
  capabilities/   the APIs carried over from v2, running on the foundation:
                  core utilities, storage, secrets, UI, views, workspace
  vscode/         the real adapters — the only place that may import `vscode`
                  at runtime, plus `defineExtension`, the composition root
  testing/        the published test surface: Test Host, fakes, mock kit
```

Rules the import-graph test holds:

- `foundation` and `capabilities` import neither `src/vscode/**` nor
  `src/testing/**`, and never name `vscode`.
- `foundation -> capabilities` is allowed only from `application/application.ts`,
  `application/plan.ts` and `modules/definition.ts` — the three places that
  aggregate capability registrations into a plan — plus a type-only import from
  `operations/context.ts`, which names the services a handler finds on its
  context. A fifth is a design decision, not a drive-by import; the allow-list
  in `tests/import-graph.test.ts` is compared against the source in both
  directions.
- Only the `vscode` layer names `vscode`; the mock kit's two files may reference
  its _types_ only.

`tests/` mirrors `src/`: a test lives at the path of the code it exercises.
Contract suites sit next to the port they pin.

`examples/starter` is a whole extension for a reader to copy. `verify:package`
copies it too, and runs its tests and its bundle against the packed package,
with the tools this repository has installed; that is why it has no lockfile. It
asks for the minor version it is in, since it may use anything that version has:
raising the version of the package raises that range as well, and the check fails
until it does.

## Invariants

Break one of these and the review will ask you to undo it:

- **`host.stop()` is the only cleanup path.** `context.subscriptions` gets one
  synchronous failsafe. Never park framework registrations on it — VS Code
  disposes `context.subscriptions` _while_ `deactivate()` is still pending, so
  safety comes from the failsafe being state-guarded and idempotent, not from
  ordering.
- **Module callbacks are synchronous and side-effect free.** A returned thenable
  is rejected at runtime.
- **Service factories are synchronous.** Async initialisation belongs in a hosted
  service.
- **Preflight catches structural errors before binding**: duplicate ids, missing,
  circular and captive dependencies.
- **A command's result and its rejection both reach the caller.** Presentation is
  VS Code's job.
- **Invalid setting values are never silently replaced.** Strict fails; lenient
  falls back _and_ records a diagnostic.

## Adding a capability

There is one way in per ability, and a new one has to arrive the same way:

1. **A port** in `foundation/platform/ports.ts`, describing only what the
   service actually calls. Plain data where the platform will let you — a port
   that mirrors a `vscode` class is a port you cannot fake.
2. **A service or a declaration** in `capabilities/`, vscode-free, reached
   through a token (`Notifications`, `Editors`, …) or a module collection
   (`module.treeViews.add`, …).
3. **An adapter** in `vscode/`, doing translation and nothing else.
4. **A fake** in `testing/fakes/`, and **a contract suite** both sides run.

What not to do: add a standalone `doTheThing()` alongside the declaration. Two
entry points make a reader guess, and the guess is what produces code that
half-works. If a helper seems to need one, that is usually a sign the service is
missing a method.

## Tests

**New behaviour needs a test, and so does a fix.** Pure logic goes in the suite
that mirrors its path under `tests/`; anything that depends on what VS Code
actually does with a handler belongs in `fixtures/extension-host`.

A test is worth having only if it fails when the behaviour is wrong. Two habits
this repo enforces:

- **Prove the detector.** When you fix a bug, check that the new test fails
  against the unfixed code. Several suites carry a comment recording what they
  caught.
- **Do not implement the same rule twice and call it verification.** The settings
  `affects` contract suite runs VS Code's own algorithm on the adapter side and
  the plain rule on the fake side, precisely so one wrong idea cannot satisfy
  both.

Fakes and real adapters share one contract suite. A fake that drifts fails the
build; that is the whole reason the Test Host is trustworthy.

Coverage has per-layer floors (`vitest.config.ts`), not just a global number:
`foundation` and the fakes are held near their current mid-90s, the adapter layer
lower because the Extension Host lane is what really exercises it.

## Commits and pull requests

Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`,
`ci:`). The body is worth writing: say what was wrong, what the failure looked
like, and how you know it is fixed.

For a merge candidate: `npm run quality`, plus `npm run verify:package` if you
touched `exports`, `files`, `examples/`, or anything about `dist`'s shape.

If you change a public API, update the relevant documentation. The samples under `docs/samples/`
are compiled by `npm run typecheck` and compared to the marked examples character for
character, so a stale example fails the suite. The `ts` examples in doc comments
are compiled too, by `tests/doc-examples.test.ts`; its header says which names an
example may leave undeclared.

## License

By contributing you agree that your contributions are licensed under the MIT
License.

## Security and private reports

Follow this project’s private reporting instructions below. If its reporting form is unavailable and no other project contact is listed, use the [shared private contact](https://github.com/kkdev92/.github/blob/main/SECURITY.md#private-contact).

## Supported versions

| Version              | Supported | Notes                                                |
| -------------------- | --------- | ---------------------------------------------------- |
| The current major    | ✅        | whatever `latest` resolves to on npm                 |
| Earlier majors       | ❌        | fixes land on the current major                      |
| `2.1.x`              | ✅        | maintained on `v2-maintenance`; `^2.x` resolves here |
| `2.0.x`, `1.x`, `0.x` | ❌        | upgrade to `2.1.x` or to the current major           |

Deliberately not a list of version numbers: one written here is correct on the day it
is written and wrong on the day the next release goes out, and nothing fails in between.
The npm badge in the readme renders the current version and cannot go stale.

The 2.x line and the current line are different codebases. A fix for one is not
automatically a fix for the other; a report should say which line it applies to, and
"both" is a valid answer.

## Reporting a vulnerability

1. **Do not open a public issue.**
2. Open a private report:
   <https://github.com/kkdev92/vscode-ext-kit/security/advisories/new>

   That is the **Report a vulnerability** button in the repository's Security
   tab; the link goes straight to it. Private reporting is enabled, so the
   advisory stays between us until there is a fix to describe.

Please include the version, the extension host (desktop or web), and the smallest
reproduction you have. A failing test against the Test Host is ideal.

## What this package does and does not do

- **No network access.** Nothing here makes a request.
- **No Node built-ins.** The framework core cannot reach the file system or the
  process; the type configuration (`types: ["vscode"]`) is what enforces that, so
  the same code runs in the web extension host. File and workspace access goes
  through VS Code's own APIs in the adapter layer.
- **No runtime dependencies.** Nothing is pulled in at install time, so the
  package contributes no transitive supply chain of its own.
- **Secrets go to VS Code's encrypted storage**, never to a memento.

## Secret values never leave the secret

This is the one property worth stating explicitly, because it is easy to violate
by accident and the kit is deliberately strict about it.

When a secret fails to parse or validate, the report carries the **key name**, the
schema vendor and an issue count — and nothing else. No message, no path, no
cause, no stack. A third-party schema routinely quotes the value it rejected, and
a validation path can name keys inside it, so none of it is propagated.

```ts
// A schema failure surfaces as: { key: 'sample.apiToken', vendor: 'zod', issueCount: 1 }
// It will not contain the token.
```

The same rule applies to logs and lifecycle diagnostics: a secret's value is never
written to either.

## Using the kit safely

**Store credentials as secrets, not state.**

```ts
// Good: declared secret, backed by VS Code's encrypted storage
const ApiToken = defineSecret({ key: 'sample.apiToken' });
module.secrets.add(ApiToken);

// Bad: a memento is plain text on disk
await context.globalState.update('apiToken', token);
```

**Validate anything that arrives from outside your code.** A command invoked from
a keybinding, a menu, or another extension carries runtime input, not typed
arguments. Give the contract an `args` validator:

```ts
const Open = defineCommandContract<readonly [path: string], void>({
  id: 'sample.open',
  args: (raw) =>
    typeof raw[0] === 'string'
      ? { ok: true, value: raw as readonly [string] }
      : { ok: false, issues: [{ message: 'expected a path' }] },
});
```

Webview messages are validated for you: the RPC layer checks the whole envelope
before any of it reaches your handler, and rejects a malformed frame rather than
acting on part of it. What is in the envelope is checked against the `protocol` of
the panel or the view (`defineWebviewProtocol`). Without one the handler gets what
arrived, and has to check it.

**Do not build webview HTML by hand.** Use the kit's HTML/CSP helpers so the
content security policy and nonce stay consistent with the resource roots.

**Errors reach your caller, not the user.** The framework does not toast
exceptions, so an error message you produce is shown only where you choose to show
it. Keep internal detail in `context.logger` and give users a sentence.
