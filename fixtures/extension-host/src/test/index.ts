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

  const api: unknown = await extension.activate();
  assert.deepEqual(api, {
    migrated: 'legacy',
    active: 'retained',
    everywhere: 'kept',
    shared: true,
    creations: 1,
    subscriptions: 1,
    legacyRemoved: true,
  });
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

  // A declared tree view, driven through its token. A nested row the view has
  // not shown yet is found only through its parent, going to a row selects it,
  // and a view that was hidden opens again without naming a row.
  const { refused, ...tree } = JSON.parse(
    (await vscode.commands.executeCommand<string>('extKitFixture.treeReport')) ?? '{}'
  ) as { refused?: string };
  assert.match(refused ?? '', /cannot resolve tree item/iu);
  assert.deepEqual(tree, {
    selected: true,
    selection: ['parent/child'],
    visible: true,
    hidden: true,
    shownAgain: true,
    reported: [false, true],
  });
  mark('tree:driven');

  // A declared webview view, driven through its token. VS Code keeps the content
  // of a view that is merely hidden, although it unloads the page and drops what
  // is sent to it meanwhile. It takes the content apart with a view that goes,
  // and hands the next one the state the page had saved.
  assert.deepEqual(
    JSON.parse((await vscode.commands.executeCommand<string>('extKitFixture.tasksReport')) ?? '{}'),
    {
      before: [true, false],
      opened: true,
      hidden: true,
      keptItsContent: true,
      arrived: false,
      loadedAgain: true,
      takenAway: true,
      aborted: true,
      back: true,
      another: true,
      states: [null, { loads: 2 }],
      reported: [true, false, true, false, true],
    }
  );
  mark('tasks:driven');

  // Messages that are sent before the page can hear them, right after its HTML. The
  // guide has an extension fill in a page like that, without waiting for a word of it.
  assert.deepEqual(
    JSON.parse(
      (await vscode.commands.executeCommand<string>('extKitFixture.messageReport')) ?? '[]'
    ),
    ['first', 'second', 'third']
  );
  mark('messages:heard');

  // A panel after it is open. VS Code does not know at once in which column one
  // opened beside an editor ended up, the title the extension gives it later is
  // the one on the tab, and once it is closed only bringing it back fails.
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  assert.deepEqual(
    JSON.parse((await vscode.commands.executeCommand<string>('extKitFixture.panelReport')) ?? '{}'),
    {
      columnAtOnce: null,
      opened: true,
      beside: true,
      renamed: true,
      moved: true,
      gone: true,
      closed: [false, false, null],
      reveal: 'Webview is disposed',
      reported: true,
    }
  );
  mark('panel:driven');

  // A wizard that the user goes back in. The row that was highlighted and the rows
  // that were ticked have to be so again in VS Code's picker, where the first row
  // is highlighted and nothing is ticked unless it takes what it is given.
  assert.deepEqual(
    JSON.parse(
      (await vscode.commands.executeCommand<string>('extKitFixture.wizardReport')) ?? '{}'
    ),
    {
      shown: ['one', 'several', 'last', 'several', 'one', 'several', 'last'],
      answers: { one: 'b', several: ['b'], last: 'a' },
    }
  );
  mark('wizard:driven');

  // The extension's log, opened through the service. The channel is one that the
  // framework created, so what is on screen has to be the lines written to it.
  assert.deepEqual(
    JSON.parse((await vscode.commands.executeCommand<string>('extKitFixture.logReport')) ?? '{}'),
    { before: false, opened: true, closed: true, again: true }
  );
  mark('log:opened');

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
    // An editor window, in every version: the oldest has no such property.
    agentManaged: false,
  });
  // The parts of a resource, which is what a keybinding can have as its `args`.
  await assert.rejects(
    async () =>
      vscode.commands.executeCommand('extKitFixture.workspaceReport', { ...inside.toJSON() }),
    /args\[0\]: must be a URI/u
  );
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

  // The events of the Editors service are VS Code's, and the editor fake fires
  // them in the order VS Code does. So the order has to be read off a real
  // window: one change for a batch, with its spans last-first; a change that
  // carries no text when a document turns unsaved or saved; a selection set
  // from code reported once the call has returned; and a change of language as
  // the same document closing and opening.
  const watchedFile = vscode.Uri.joinPath(firstFolder.uri, 'events.txt');
  await vscode.workspace.fs.writeFile(watchedFile, new TextEncoder().encode('one\ntwo\nthree\n'));
  const events = JSON.parse(
    (await vscode.commands.executeCommand<string>('extKitFixture.eventReport', watchedFile)) ?? '{}'
  ) as {
    steps: Record<string, { lines: string[]; batches: string[][] } | undefined>;
    reportedBeforeReturn: boolean;
    sameAfterLanguage: boolean;
    createdUri: string;
  };
  const createdName = events.createdUri.replace(/^untitled:/u, '');
  /** The lines of one step that start with `prefix`, in the order they arrived. */
  const reported = (step: string, prefix: string): string[] =>
    (events.steps[step]?.lines ?? []).filter((line) => line.startsWith(prefix));
  /** The lines of one step about one document, whatever their kind. */
  const about = (step: string, name: string): string[] =>
    (events.steps[step]?.lines ?? []).filter((line) => line.split(' ')[1] === name);
  /** Everything the declared watcher was handed during one step. */
  const batched = (step: string): string[] => (events.steps[step]?.batches ?? []).flat();
  const everyStep = Object.keys(events.steps);

  // Loading opens the document and moves no editor.
  assert.deepEqual(reported('load', 'open events.txt'), [
    'open events.txt plaintext v1 closed=false',
  ]);
  assert.deepEqual(reported('load', 'active'), []);

  // Showing it makes its editor the active one, and by the time a listener is
  // told, the service reads the same editor it was handed.
  for (const step of ['show', 'create', 'back']) {
    const moves = reported(step, 'active');
    assert.ok(moves.length > 0, `no active editor change was reported while "${step}" ran`);
    for (const move of moves) {
      assert.match(move, /^active (\S+) \(reads \1\)$/u);
    }
  }
  assert.equal(reported('show', 'active').at(-1), 'active events.txt (reads events.txt)');
  assert.equal(reported('create', 'active').at(-1), `active ${createdName} (reads ${createdName})`);
  assert.equal(reported('back', 'active').at(-1), 'active events.txt (reads events.txt)');

  // A batch is one change, its spans last-first and in the coordinates the
  // document had before it. The first edit of a saved document is followed by
  // a change with no spans, which is the document turning unsaved.
  assert.deepEqual(reported('edit', 'change events.txt'), [
    'change events.txt v2 dirty=false undefined [3+0:">"@0:3-0:3 | 0+0:"<"@0:0-0:0]',
    'change events.txt v2 dirty=true undefined []',
  ]);
  assert.deepEqual(reported('again', 'change events.txt'), [
    'change events.txt v3 dirty=true undefined [0+0:"!"@0:0-0:0]',
  ]);
  // An undo and a redo say so, and are changes like any other.
  const undone = reported('undo', 'change events.txt');
  assert.equal(undone.length, 1, `an undo was reported as ${JSON.stringify(undone)}`);
  assert.match(undone[0] ?? '', /^change events\.txt v4 dirty=true undo \[[^\]]+\]$/u);
  const redone = reported('redo', 'change events.txt');
  assert.equal(redone.length, 1, `a redo was reported as ${JSON.stringify(redone)}`);
  assert.match(redone[0] ?? '', /^change events\.txt v5 dirty=true redo \[[^\]]+\]$/u);

  // A selection set through the service's editor is reported after that call
  // has returned, as the work of a command; one the cursor keys made, as theirs.
  assert.equal(
    events.reportedBeforeReturn,
    false,
    'a selection set from code was reported before the call returned'
  );
  assert.deepEqual(reported('select', 'selection events.txt'), [
    'selection events.txt command 1:0-1:3',
  ]);
  const byKeyboard = reported('keyboard', 'selection events.txt');
  assert.equal(byKeyboard.length, 1, `a cursor key was reported as ${JSON.stringify(byKeyboard)}`);
  assert.match(byKeyboard[0] ?? '', /^selection events\.txt keyboard \d+:\d+-\d+:\d+$/u);

  // Saving: the document turns saved, which is reported as changes with no
  // spans, and then it is saved. Its text does not change.
  const saving = about('save', 'events.txt');
  const savedAt = saving.findIndex((line) => line.startsWith('save '));
  assert.equal(saving[savedAt], 'save events.txt v5 dirty=false');
  assert.equal(
    reported('save', 'save events.txt').length,
    1,
    `one save was reported as ${saving.join(' / ')}`
  );
  const beforeSave = saving.slice(0, savedAt).filter((line) => line.startsWith('change '));
  assert.ok(beforeSave.length > 0, `nothing was reported before the save: ${saving.join(' / ')}`);
  for (const change of reported('save', 'change events.txt')) {
    assert.equal(change, 'change events.txt v5 dirty=false undefined []');
  }

  // A change of language is the same document closing and opening, and it is
  // not closed.
  assert.deepEqual(
    about('language', 'events.txt').filter((line) => /^(?:open|close) /u.test(line)),
    ['close events.txt plaintext closed=false', 'open events.txt markdown v5 closed=false']
  );
  assert.equal(
    events.sameAfterLanguage,
    true,
    'the document at the URI was another object once its language had changed'
  );

  // A document made from text opens, and then turns unsaved.
  assert.deepEqual(
    about('create', createdName)
      .filter((line) => /^(?:open|change|save|close) /u.test(line))
      .slice(0, 2),
    [
      `open ${createdName} markdown v1 closed=false`,
      `change ${createdName} v1 dirty=true undefined []`,
    ]
  );

  // The declared watcher, on what VS Code really reports. A change with no
  // spans is not a change to it: one entry for the edit that had two events,
  // and none for the save. A change of language reaches it as both halves.
  assert.equal(
    batched('edit').filter((entry) => entry === 'change events.txt').length,
    1,
    `the watcher was handed ${JSON.stringify(events.steps['edit']?.batches)} for one edit`
  );
  assert.ok(
    batched('save').includes('save events.txt'),
    `the watcher was not told of the save: ${JSON.stringify(events.steps['save']?.batches)}`
  );
  assert.equal(
    batched('save').includes('change events.txt'),
    false,
    `the watcher took the document turning saved for a change to its text: ` +
      JSON.stringify(events.steps['save']?.batches)
  );
  assert.deepEqual(
    batched('language').filter((entry) => /^(?:open|close) events\.txt$/u.test(entry)),
    ['close events.txt', 'open events.txt']
  );
  // A channel of the Output panel is a document to VS Code: showing one opens
  // it and every line written to it is a change, which is what the service
  // reports. The watcher hears none of it, or a handler that logs would be
  // woken by its own lines.
  const fromChannel = (events.steps['output']?.lines ?? []).filter((line) =>
    /^(?:open|change) output /u.test(line)
  );
  assert.ok(
    fromChannel.some((line) => line.startsWith('open ')) &&
      fromChannel.some((line) => line.startsWith('change ')),
    `the Output channel was not reported as a document: ${JSON.stringify(events.steps['output'])}`
  );
  for (const step of everyStep) {
    assert.deepEqual(
      batched(step).filter((entry) => entry.endsWith(' output') && !entry.startsWith('active ')),
      [],
      `the watcher was told about the Output channel while "${step}" ran`
    );
  }
  // Whether a move between two editors passes through no editor is how the
  // workbench happened to swap them, so it is recorded rather than required.
  mark(
    `events:report:${JSON.stringify({
      steps: everyStep.length,
      throughNone: ['show', 'create', 'back'].map(
        (step) => `${step}:${String(reported(step, 'active none').length > 0)}`
      ),
      changesBeforeSave: beforeSave.length,
      fromChannel: fromChannel.length,
    })}`
  );
  // Left as they were found: nothing unsaved, and the panel closed again.
  await vscode.commands.executeCommand('workbench.action.closePanel');
  const createdForEvents = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.toString() === events.createdUri
  );
  if (createdForEvents !== undefined) {
    await vscode.window.showTextDocument(createdForEvents);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }

  // What a settings change answers about one key rests on which keys VS Code
  // names for the change, so it has to be read off real changes: one key
  // written, the same key written for one language, the section written as
  // one object in the folder's settings file, two keys that share a prefix
  // written at once, and a key written beside a key of another section whose
  // name starts with this section's.
  const settingsFile = vscode.Uri.joinPath(firstFolder.uri, '.vscode', 'settings.json');
  const changes = JSON.parse(
    (await vscode.commands.executeCommand<string>(
      'extKitFixture.settingsReport',
      inside,
      settingsFile
    )) ?? '{}'
  ) as Record<
    string,
    {
      told: Record<'keys' | 'markdown' | 'plaintext' | 'inside', string[]>[];
      platform: string[][];
      platformSection: boolean[];
      watched: unknown[];
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    }
  >;
  const changeIn = (step: string) => {
    const entry = changes[step];
    assert.ok(entry, `the settings report has no step "${step}"`);
    return entry;
  };
  // Every key the change events of a step said yes for, in the order the
  // fixture declares them: for a question without a scope, or with one.
  const saidYes = (step: string, scope: 'keys' | 'markdown' | 'plaintext' | 'inside'): string[] =>
    ['tone', 'toneExtra', 'limit'].filter((key) =>
      changeIn(step).told.some((event) => event[scope].includes(key))
    );
  const namedByPlatform = (step: string): string[] =>
    ['tone', 'toneExtra', 'limit'].filter((key) =>
      changeIn(step).platform.some((keys) => keys.includes(key))
    );

  // One key written: the change is about that key and no other, a key that
  // shares its prefix included, and about it under every scope.
  assert.equal(changeIn('key').after['tone'], 'loud');
  for (const scope of ['keys', 'markdown', 'plaintext', 'inside'] as const) {
    assert.deepEqual(
      saidYes('key', scope),
      ['tone'],
      `one key was written, and asked with "${scope}" the change was about ${JSON.stringify(saidYes('key', scope))}`
    );
  }

  // The same key written for one language: a change to the key, and under a
  // scope only where what the key reads moved.
  assert.equal(changeIn('language').after['toneInMarkdown'], 'soft');
  assert.equal(changeIn('language').after['tone'], 'loud');
  assert.deepEqual(saidYes('language', 'keys'), ['tone']);
  assert.deepEqual(saidYes('language', 'markdown'), ['tone']);
  assert.deepEqual(
    saidYes('language', 'plaintext'),
    [],
    'a value written for Markdown was reported as a change for plain text'
  );
  assert.deepEqual(saidYes('language', 'inside'), []);

  // Never narrower than VS Code: a key VS Code names for a change is a key the
  // change event says yes for.
  for (const step of Object.keys(changes)) {
    assert.deepEqual(
      namedByPlatform(step).filter((key) => !saidYes(step, 'keys').includes(key)),
      [],
      `VS Code named a key in "${step}" that the change event said no for`
    );
  }

  // The section written as one object. VS Code reads the key out of it and
  // names the section, not the key, which is why a change that names no key of
  // the section counts for all of them. Noticing the file is the workbench's
  // doing, so a change that never arrived is reported rather than failed on.
  const object = changeIn('object');
  const objectRead = object.before['limit'] !== object.after['limit'];
  if (objectRead) {
    assert.ok(
      saidYes('object', 'keys').includes('limit') && saidYes('object', 'inside').includes('limit'),
      `the key's value moved from ${String(object.before['limit'])} to ${String(object.after['limit'])} ` +
        `through the section, and the change was about ${JSON.stringify(object.told)}`
    );
  }

  // Two keys that share a prefix, the longer first. Whether VS Code names the
  // shorter one for such a change is recorded rather than required.
  const pair = changeIn('pair');

  // A key of this section listed after a key of another section, whose name is
  // this section's with more characters on the end. What VS Code answers for
  // the section itself then is recorded rather than required. Where it names
  // the key, the change has to arrive whatever was said for the section: at a
  // listener, at a watch on the key, and in what a read without a scope
  // returns. Noticing the file is the workbench's doing, as above.
  const neighbour = changeIn('neighbour');
  const neighbourNamed = namedByPlatform('neighbour').includes('tone');
  if (neighbourNamed) {
    assert.deepEqual(
      saidYes('neighbour', 'keys'),
      ['tone'],
      `a key written beside another section's reached a listener as ${JSON.stringify(neighbour.told)}`
    );
    assert.deepEqual(
      neighbour.watched,
      ['beside'],
      `a watch on a key written beside another section's was handed ${JSON.stringify(neighbour.watched)}`
    );
    assert.equal(
      neighbour.after['tone'],
      'beside',
      `a key written beside another section's still read ${JSON.stringify(neighbour.after['tone'])}`
    );
  }

  mark(
    `settings:report:${JSON.stringify({
      steps: Object.keys(changes).length,
      objectRead,
      objectNamedByPlatform: namedByPlatform('object'),
      pairMoved: ['tone', 'toneExtra'].filter((key) => pair.before[key] !== pair.after[key]),
      pairNamedByPlatform: namedByPlatform('pair'),
      pairAnswered: saidYes('pair', 'keys'),
      neighbourNamed,
      neighbourSectionByPlatform: neighbour.platformSection,
    })}`
  );

  // Which tab a shown document gets is VS Code's answer to what the Editors
  // service passed on, so it is read back from the window: a preview when one
  // was asked for, a tab that stays when one was not. What VS Code does with a
  // document that has unsaved changes is recorded rather than required: which
  // tab it gets when a preview is asked for, and whether it gets an editor
  // when it was loaded and nothing asked to show it.
  const tabOf = (uri: string): vscode.Tab | undefined =>
    vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .find((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri);
  const throughService = async (
    target: vscode.Uri | string,
    preview: boolean | null,
    shown: boolean
  ): Promise<string> =>
    (await vscode.commands.executeCommand<string>(
      'extKitFixture.shownTab',
      target,
      preview,
      shown
    )) ?? '';
  const tabWithin = async (uri: string, limit: number): Promise<number | null> => {
    const started = Date.now();
    while (Date.now() - started <= limit) {
      if (tabOf(uri) !== undefined) {
        return Date.now() - started;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  };

  const previewed = vscode.Uri.joinPath(firstFolder.uri, 'previewed.txt');
  const kept = vscode.Uri.joinPath(firstFolder.uri, 'kept.txt');
  await vscode.workspace.fs.writeFile(previewed, new TextEncoder().encode('previewed\n'));
  await vscode.workspace.fs.writeFile(kept, new TextEncoder().encode('kept\n'));
  const previewsOn =
    vscode.workspace.getConfiguration('workbench.editor').get<boolean>('enablePreview') !== false;

  const asPreview = tabOf(await throughService(previewed, true, true))?.isPreview;
  const asKept = tabOf(await throughService(kept, false, true))?.isPreview;
  // With preview editors turned off there is no preview to get. The lane's
  // window has them on unless something changed that.
  if (previewsOn) {
    assert.equal(asPreview, true, 'a document shown as a preview did not get a preview tab');
  }
  assert.equal(asKept, false, 'a document shown to stay got a preview tab');

  const unsavedUri = await throughService('unsaved\n', true, true);
  const unsavedAsPreview = tabOf(unsavedUri)?.isPreview ?? null;
  const loadedUri = await throughService('loaded\n', null, false);
  const loadedTabAtOnce = tabOf(loadedUri) !== undefined;
  const loadedTabAfter = await tabWithin(loadedUri, 3000);
  const emptyUri = await throughService('', null, false);
  const emptyTabAfter = await tabWithin(emptyUri, 1500);
  mark(
    `tabs:report:${JSON.stringify({
      previewsOn,
      asPreview: asPreview ?? null,
      asKept: asKept ?? null,
      unsavedAsPreview,
      loadedTabAtOnce,
      loadedTabAfter,
      emptyTabAfter,
    })}`
  );
  // Left as they were found: the two files closed, and nothing unsaved.
  for (const uri of [unsavedUri, loadedUri, emptyUri]) {
    const unsaved = vscode.workspace.textDocuments.find(
      (candidate) => candidate.uri.toString() === uri
    );
    if (unsaved !== undefined && !unsaved.isClosed) {
      await vscode.window.showTextDocument(unsaved);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    }
  }
  for (const uri of [previewed, kept]) {
    const tab = tabOf(uri.toString());
    if (tab !== undefined) {
      await vscode.window.tabGroups.close(tab);
    }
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

  // The system clipboard is the one thing this lane shares with whoever
  // started it, so it is driven only on request. What was on it is theirs:
  // nothing read from it goes into a message or a marker, and it is put back
  // unless something else has been copied in the meantime.
  if (process.env['VSCODE_EXT_KIT_CLIPBOARD'] === '1') {
    const stamp = String(Date.now());
    const written = `ext-kit fixture ${stamp}: written by the service, 日本語`;
    const placed = `ext-kit fixture ${stamp}: placed by VS Code, 日本語`;
    const before = await vscode.env.clipboard.readText();
    try {
      // The service writes, and both the service and VS Code read it back.
      const readBack = await vscode.commands.executeCommand<string>(
        'extKitFixture.clipboardReport',
        written
      );
      assert.ok(readBack === written, 'the Clipboard service did not read back what it wrote');
      assert.ok(
        (await vscode.env.clipboard.readText()) === written,
        'VS Code did not find on the clipboard what the Clipboard service wrote'
      );
      // VS Code writes, and the service reads it.
      await vscode.env.clipboard.writeText(placed);
      assert.ok(
        (await vscode.commands.executeCommand<string>('extKitFixture.clipboardReport')) === placed,
        'the Clipboard service did not read what VS Code put on the clipboard'
      );
    } finally {
      const now = await vscode.env.clipboard.readText();
      if (now === written || now === placed) {
        await vscode.env.clipboard.writeText(before);
      }
    }
    mark('clipboard:round-trip');
  }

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
