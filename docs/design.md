# Understand the extension lifecycle

[Guides](index.md) · [Starter](../examples/starter/README.md)

## Why vscode-ext-kit

As an extension grows, it can become hard to see which commands, services and
views it registers. The kit collects those declarations into a plan that you
can [inspect from the command line](cli.md). It checks for duplicate IDs,
missing services and dependency cycles before activation.

Run that same plan against VS Code or against the Test Host. The host tracks the
registrations it owns and unwinds them on shutdown. Direct calls to external
APIs and their side effects remain the extension's responsibility.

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

- **Nothing unwinds on a crash**: If the extension host is killed, `deactivate` never runs — persist what matters when the operation that produced it completes, not during shutdown
- **The shutdown budget is shared and hard**: VS Code races _every_ extension's deactivation against 5 seconds and then exits; the framework's own budget (3 s by default) sits inside that, and past it pending work is abandoned rather than awaited — the `application.shutdownTimeout` diagnostic names what was still holding on. Undoing a start that failed has a budget of the same length
- **Rollback covers what the framework owns**: registrations, the services it created, resources placed in one of its scopes, started hosted services — it cannot un-write a file or un-send a request
- **Leak detection has the same boundary**: it sees what the framework tracks, and nothing else
- **Cancellation is cooperative**: aborting a signal asks a handler to stop; one that ignores its signal keeps running, and the framework cannot terminate it
- **The Test Host does not reproduce VS Code**: it renders no UI, interprets no contribution point, and does not substitute a direct `import "vscode"`
- **No log-level filtering, deliberately**: the framework writes to a `LogOutputChannel` and VS Code owns the level — per channel, persisted, in the Output panel. An extension cannot raise its own channel's level, so a `logLevel` setting of your own can only ever make the log quieter; `filterLogger` applies one to the loggers you hand out

---

## How It Works

```mermaid
flowchart TD
  Modules["defineModule"] --> Compile["compileApplication"]
  Compile --> Plan["ApplicationPlan"]
  Plan --> Host["ApplicationHost"]
  Host --> Real["VS Code adapters"]
  Host --> Test["Test Host fakes"]
```

A module describes the registrations. Compilation produces an immutable plan.
The host runs the plan with either the VS Code adapters or the Test Host fakes.

**A module is a value.** Its callback runs once, synchronously, with no side
effects, and produces a frozen description. Anything that needs to _happen_
happens later, in a hosted service or a handler.

**Preflight checks the plan.** At import time, `defineExtension` rejects invalid registrations.
At activation, runtime preflight also checks where modules execute. A
`workspace-node` module can run in a Codespace opened in a browser. A web
worker cannot load it, even on desktop. Custom environments can set
`HostEnvironment.runtime` to `node` or `webworker` independently of `uiKind`.

**Every unit of work is an operation.** Commands, watcher batches and webview
requests each get an ID, a logger, a combined
`AbortSignal`, a progress session and a resource scope that is disposed when the
work settles.

**Ownership is explicit.** The host owns registrations and declared UI. The
container owns singletons and disposes them in reverse creation order. Each
operation owns what it resolved. `deactivate()` unwinds these resources once.
