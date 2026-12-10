import assert from 'node:assert/strict';

import * as vscode from 'vscode';

import { createVSCodeEnvironmentCapability } from '../../../../dist/vscode/foundation/environment.js';
import { mark } from '../markers.js';

/**
 * Entry point for `extensionTestsPath`.
 *
 * No test framework: VS Code awaits this function, and the process exits when it
 * resolves, which is exactly the shutdown the marker file is there to capture.
 */
export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('ext-kit-fixtures.extension-host');
  assert.ok(extension, 'fixture extension was not found by VS Code');

  await extension.activate();
  assert.equal(extension.isActive, true, 'extension did not activate');
  assert.equal(createVSCodeEnvironmentCapability().read().runtime, 'node');

  const document = await vscode.workspace.openTextDocument({ content: '' });
  const editor = await vscode.window.showTextDocument(document);
  assert.equal(await vscode.commands.executeCommand('extKitFixture.groupedEdit'), true);
  assert.equal(document.getText(), 'kit');
  // The next edit opens no boundary of its own. One undo must still leave
  // the earlier pipeline intact even though its final stage had no edits.
  assert.equal(
    await editor.edit((edit) => edit.insert(document.positionAt(3), '!'), {
      undoStopBefore: false,
      undoStopAfter: true,
    }),
    true
  );
  await vscode.commands.executeCommand('undo');
  assert.equal(document.getText(), 'kit', 'undo also removed the preceding grouped edit');
  await vscode.commands.executeCommand('undo');
  assert.equal(document.getText(), '');

  // The editor fake copies these answers, so they have to be VS Code's: edits
  // that meet at one position land in the order they were given, an insert at
  // the start of a replaced span lands before the replacement, and a batch
  // whose ranges overlap is rejected with nothing applied.
  assert.deepEqual(
    JSON.parse((await vscode.commands.executeCommand<string>('extKitFixture.editReport')) ?? '{}'),
    {
      touching: 'ABab<X>ef',
      insertListedAfterReplace: 'ab<Xef',
      overlapping: 'Overlapping ranges are not allowed!',
      afterOverlapping: 'abcdef',
    }
  );
  assert.equal(document.getText(), '');

  // The command fakes copy this one: a registration unregisters once. Disposed
  // again after the id was registered a second time, the first registration
  // leaves the second in place.
  const firstRegistration = vscode.commands.registerCommand('extKitFixture.again', () => 'first');
  firstRegistration.dispose();
  const secondRegistration = vscode.commands.registerCommand('extKitFixture.again', () => 'second');
  firstRegistration.dispose();
  assert.equal(await vscode.commands.executeCommand<string>('extKitFixture.again'), 'second');
  secondRegistration.dispose();

  // The framework registered this through the real capability, and the handler's
  // return value has to survive the real executeCommand round trip.
  const result = await vscode.commands.executeCommand<string>('extKitFixture.probe');
  assert.match(
    result ?? '',
    /^command:extKitFixture\.probe#\d+$/,
    `unexpected command result: ${String(result)}`
  );

  // A rejection from a handler must reach the caller rather than being swallowed.
  await assert.rejects(
    () => Promise.resolve(vscode.commands.executeCommand('extKitFixture.doesNotExist')),
    'executing an unregistered command should reject'
  );

  // A webview view through its real lifecycle. The framework gives each
  // incarnation its own RPC channel and closes it with that incarnation — a
  // claim about what VS Code does with a view, which only VS Code can settle.
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 600));

  await vscode.commands.executeCommand('extKitFixture.sidebar.focus');
  await settle();
  // Two ways to take the view off screen, because they are not the same thing
  // to the workbench: closing the sidebar merely hides it, while moving to
  // another container can retire the pane behind it.
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await settle();
  await vscode.commands.executeCommand('workbench.view.scm');
  await settle();
  await vscode.commands.executeCommand('workbench.view.extensions');
  await settle();
  await vscode.commands.executeCommand('extKitFixture.sidebar.focus');
  await settle();

  mark(`view:report:${await vscode.commands.executeCommand<string>('extKitFixture.viewReport')}`);

  // The Workspace service forwards to VS Code, so in a real host its answers
  // have to be VS Code's own: the folder list, which folder a resource is in,
  // and the relative path with and without the folder's name.
  const folders = vscode.workspace.workspaceFolders ?? [];
  const firstFolder = folders[0];
  assert.ok(firstFolder, 'the lane opens a workspace folder');
  const inside = vscode.Uri.joinPath(firstFolder.uri, 'sub', 'file.txt');
  const answered: unknown = JSON.parse(
    (await vscode.commands.executeCommand<string>('extKitFixture.workspaceReport', inside)) ?? '{}'
  );
  assert.deepEqual(answered, {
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
  // Equal to VS Code is the contract; this is what that means in this lane.
  assert.equal((answered as { withoutName: string }).withoutName, 'sub/file.txt');
  mark(`workspace:report:${JSON.stringify(answered)}`);

  // The Editors service hands out VS Code's documents, so what it says about
  // one has to hold in a real window, and the editor fake copies these answers:
  // loading is not showing, one object stands for a document by every route,
  // a batch moves the version by one and a batch that changes nothing by none,
  // a document made from text starts unsaved, and an editor shown with the
  // focus left alone is still the active one.
  const listed = vscode.Uri.joinPath(firstFolder.uri, 'documents.txt');
  await vscode.workspace.fs.writeFile(listed, new TextEncoder().encode('one\ntwo\nthree\n'));
  const missing = vscode.Uri.joinPath(firstFolder.uri, 'not-there.txt');
  const documents = JSON.parse(
    (await vscode.commands.executeCommand<string>(
      'extKitFixture.documentReport',
      listed,
      missing
    )) ?? '{}'
  ) as { missingOpen: string; missingShow: string; createdUri: string };
  const { missingOpen, missingShow, createdUri, ...settled } = documents;
  assert.deepEqual(settled, {
    knownBefore: false,
    afterLoad: {
      activeUnchanged: true,
      sameByUri: true,
      sameAgain: true,
      listed: true,
      version: 1,
      isDirty: false,
      isUntitled: false,
      isClosed: false,
      lineCount: 4,
      secondLine: 'two',
    },
    afterShow: { sameDocument: true, activeIsShown: true, selected: 'two' },
    afterEdit: { version: 2, isDirty: true, firstLine: '<one>' },
    afterEmpty: { applied: true, version: 2 },
    created: {
      scheme: 'untitled',
      isUntitled: true,
      isDirty: true,
      languageId: 'markdown',
      version: 1,
      text: '# Report\n',
      activeIsCreated: true,
      listed: true,
    },
    preserved: { sameDocument: true, activeIsShown: true },
  });
  // A resource that is not there is a rejection that names it, from loading
  // and from showing alike.
  assert.match(missingOpen, /^cannot open .*not-there\.txt/u);
  assert.match(missingShow, /^cannot open .*not-there\.txt/u);
  // And VS Code agrees about where that left the window.
  const platformDocument = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.toString() === listed.toString()
  );
  assert.equal(platformDocument?.getText(), '<one>\ntwo\nthree\n');
  assert.equal(platformDocument?.version, 2);
  assert.equal(vscode.window.activeTextEditor?.document, platformDocument);
  const createdDocument = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.toString() === createdUri
  );
  assert.equal(createdDocument?.getText(), '# Report\n');
  assert.equal(createdDocument?.languageId, 'markdown');
  mark(`documents:report:${JSON.stringify(settled)}`);
  // Left as they were found: nothing unsaved for the rest of the run to trip on.
  assert.equal(await platformDocument?.save(), true);
  if (createdDocument !== undefined) {
    await vscode.window.showTextDocument(createdDocument);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }

  // The fixture registered a timeline provider through a raw registration. VS
  // Code refuses a second provider under an id that is in use, so the refusal
  // shows the host holds the one registered at activation.
  assert.throws(
    () =>
      vscode.workspace.registerTimelineProvider('extKitFixture.timeline', 'Duplicate', 'file', {
        provideTimeline: () => undefined,
      }),
    /already exists/u,
    'the timeline provider registered at activation is not held by the host'
  );
  // Whether the Timeline view then asks it is the workbench's decision — the
  // view has to be visible and following an editor — so the fixture records a
  // request and the driver reports it without requiring one.
  const historied = vscode.Uri.joinPath(firstFolder.uri, 'timeline.txt');
  await vscode.workspace.fs.writeFile(historied, new TextEncoder().encode('timeline\n'));
  await vscode.window.showTextDocument(historied);
  await vscode.commands.executeCommand('timeline.focus');
  await settle();

  // Answers S-1/S-2: what the runtime actually offers in this host.
  const globals = globalThis as {
    DisposableStack?: unknown;
    AsyncDisposableStack?: unknown;
  };
  mark(
    `probe:${JSON.stringify({
      vscode: vscode.version,
      node: process.version,
      abortSignalAny: typeof AbortSignal.any,
      abortSignalTimeout: typeof AbortSignal.timeout,
      symbolDispose: typeof (Symbol as { dispose?: symbol }).dispose,
      symbolAsyncDispose: typeof (Symbol as { asyncDispose?: symbol }).asyncDispose,
      disposableStack: typeof globals.DisposableStack,
      asyncDisposableStack: typeof globals.AsyncDisposableStack,
      uiKind: vscode.env.uiKind === vscode.UIKind.Web ? 'web' : 'desktop',
      remoteName: vscode.env.remoteName ?? 'local',
    })}`
  );

  mark('test:done');
}
