import * as vscode from 'vscode';
import { createVSCodeEnvironmentCapability } from '../../../../dist/vscode/foundation/environment.js';

/** Minimal assertion helper: `node:assert` is not available in a worker. */
function check(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`web fixture: ${message}`);
  }
}

interface FixtureExports {
  readonly trace: readonly string[];
}

/**
 * Entry point for `extensionTestsPath` in the browser host.
 *
 * Answers the question the desktop lane cannot: does the runtime core actually
 * load and run in a Web Worker, and which modern runtime features are present
 * there? The worker's engine is the user's browser, which VS Code does not pin.
 */
export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension<FixtureExports>(
    'ext-kit-fixtures.web-extension'
  );
  check(extension !== undefined, 'extension was not found by VS Code');

  const exports = await extension.activate();
  check(extension.isActive, 'extension did not activate in the web host');

  check(vscode.env.uiKind === vscode.UIKind.Web, 'expected the Web UI kind');
  check(
    createVSCodeEnvironmentCapability().read().runtime === 'webworker',
    'expected a web worker extension host'
  );

  const result = await vscode.commands.executeCommand<string>('extKitWebFixture.probe');
  check(
    /^command:extKitWebFixture\.probe#\d+$/.test(result ?? ''),
    `command result did not cross the worker boundary: ${String(result)}`
  );

  const trace = exports.trace;
  check(trace.includes('activate:start'), 'activation did not begin');
  check(trace.includes('activate:end'), 'activation did not complete');
  check(trace.includes('hosted:start'), 'hosted service did not start');
  // Settings resolved through the real VS Code configuration service, in a worker.
  check(trace.includes('command:true'), `settings default was not read: ${trace.join(', ')}`);

  // The Workspace service forwards to VS Code, so its answers here have to be
  // VS Code's own, on whatever file system the browser host mounted the folder.
  const folders = vscode.workspace.workspaceFolders ?? [];
  const firstFolder = folders[0];
  check(firstFolder !== undefined, 'the lane opens a workspace folder');
  const inside = vscode.Uri.joinPath(firstFolder.uri, 'sub', 'file.txt');
  const answered =
    (await vscode.commands.executeCommand<string>('extKitWebFixture.workspaceReport', inside)) ??
    '';
  const expected = JSON.stringify({
    folders: folders.map(
      (folder) => `${String(folder.index)}:${folder.name}:${folder.uri.toString()}`
    ),
    folderOf: vscode.workspace.getWorkspaceFolder(inside)?.name ?? null,
    relativePath: vscode.workspace.asRelativePath(inside),
    withName: vscode.workspace.asRelativePath(inside, true),
    withoutName: vscode.workspace.asRelativePath(inside, false),
    folderItself: vscode.workspace.asRelativePath(firstFolder.uri),
    trusted: vscode.workspace.isTrusted,
  });
  check(answered === expected, `Workspace answered ${answered}, VS Code ${expected}`);
  console.log(`EXT_KIT_WEB_WORKSPACE ${answered}`);

  // The fixture registered a timeline provider through a raw registration. VS
  // Code refuses a second provider under an id that is in use, so the refusal
  // shows the worker's host holds the one registered at activation.
  let refusal = 'accepted';
  try {
    vscode.workspace
      .registerTimelineProvider('extKitWebFixture.timeline', 'Duplicate', '*', {
        provideTimeline: () => undefined,
      })
      .dispose();
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  }
  check(
    /already exists/u.test(refusal),
    `the timeline provider registered at activation is not held by the host: ${refusal}`
  );

  const globals = globalThis as {
    DisposableStack?: unknown;
    AsyncDisposableStack?: unknown;
  };
  const probe = {
    vscode: vscode.version,
    uiKind: 'web',
    abortSignalAny: typeof AbortSignal.any,
    abortSignalTimeout: typeof AbortSignal.timeout,
    symbolDispose: typeof (Symbol as { dispose?: symbol }).dispose,
    symbolAsyncDispose: typeof (Symbol as { asyncDispose?: symbol }).asyncDispose,
    disposableStack: typeof globals.DisposableStack,
    asyncDisposableStack: typeof globals.AsyncDisposableStack,
    aggregateError: typeof AggregateError,
  };

  // The worker console is forwarded to the driver's stdout, which is the only way
  // to report out of here. This records what the harness browser offers; the
  // framework must not *depend* on any of it, because the worker engine is
  // whatever browser the user happens to have.
  console.log(`EXT_KIT_WEB_PROBE ${JSON.stringify(probe)}`);
  console.log('EXT_KIT_WEB_OK');
}
