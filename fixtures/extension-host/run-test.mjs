// Drives a real VS Code Extension Host, then asserts the shutdown ordering the
// framework's design depends on.
//
// The ordering claim (deactivate() is awaited to completion, and only then are
// context.subscriptions disposed) came from reading VS Code's source. This checks
// it against the shipped product, on whichever version is under test.

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';

import { runTests } from '@vscode/test-electron';

const here = import.meta.dirname;
const extensionDevelopmentPath = resolve(here);
const extensionTestsPath = resolve(here, 'out/test/index.js');

const scratch = mkdtempSync(join(tmpdir(), 'ext-kit-eh-'));
const markerFile = join(scratch, 'markers.log');
const workspace = join(scratch, 'workspace');
writeFileSync(markerFile, '', 'utf8');
// Created: VS Code opens no folder at all for a path that does not exist.
mkdirSync(workspace);

const version = process.env['VSCODE_VERSION'] ?? 'stable';
// The system clipboard belongs to whoever started the run, so the lane leaves
// it alone unless it is asked to drive it.
const driveClipboard = process.env['VSCODE_EXT_KIT_CLIPBOARD'] === '1';

/** Fails with the full marker log, which is the only useful diagnostic here. */
function fail(message, markers) {
  throw new Error(`${message}\n\nmarkers:\n${markers.map((m) => `  ${m}`).join('\n')}`);
}

try {
  await runTests({
    version,
    extensionDevelopmentPath,
    extensionTestsPath,
    // A clean, trusted, extension-free host: the fixture must be the only thing
    // affecting the ordering under test.
    launchArgs: [
      workspace,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${join(scratch, 'user-data')}`,
      `--shared-data-dir=${join(scratch, 'shared-data')}`,
    ],
    extensionTestsEnv: {
      VSCODE_EXT_KIT_MARKERS: markerFile,
      VSCODE_EXT_KIT_CLIPBOARD: driveClipboard ? '1' : '0',
    },
  });

  const markers = readFileSync(markerFile, 'utf8').split('\n').filter(Boolean);
  const index = (name) => markers.findIndex((entry) => entry.startsWith(name));

  const probe = markers.find((entry) => entry.startsWith('probe:'));
  if (probe !== undefined) {
    process.stdout.write(`runtime probe: ${probe.slice('probe:'.length)}\n`);
  }

  for (const required of [
    'activate:start',
    'activate:end',
    'hosted:start',
    'command:invoked',
    'test:done',
    'deactivate:start',
    'hosted:stop',
    'deactivate:end',
  ]) {
    if (index(required) === -1) {
      fail(`missing marker "${required}"`, markers);
    }
  }

  if (index('hosted:start') > index('activate:end')) {
    fail('hosted service started after activation completed', markers);
  }
  if (index('hosted:stop') < index('deactivate:start')) {
    fail('hosted service stopped before deactivate began', markers);
  }
  if (index('hosted:stop') > index('deactivate:end')) {
    fail('hosted service stopped after deactivate finished', markers);
  }

  // MEASURED, and it contradicts what VS Code's source suggested: the
  // subscriptions are disposed *while* deactivate() is still pending, not after
  // it resolves. So the failsafe is NOT a no-op by virtue of ordering.
  //
  // What has to hold is therefore stronger and order-independent: whenever the
  // failsafe fires, cleanup must still happen exactly once and deactivate must
  // still run to completion. That is what a state-guarded, idempotent
  // beginStop()/stop() buys, and it is what is asserted here.
  const count = (name) => markers.filter((entry) => entry.startsWith(name)).length;

  const subscription = index('subscription:dispose');
  if (subscription === -1) {
    process.stdout.write('note: context.subscriptions were not disposed before exit\n');
  } else if (subscription < index('deactivate:end')) {
    process.stdout.write(
      'observed: context.subscriptions disposed DURING deactivate() ' +
        '(the failsafe fires mid-flight, so it must be idempotent)\n'
    );
  } else {
    process.stdout.write('observed: context.subscriptions disposed after deactivate() finished\n');
  }

  if (count('hosted:stop') !== 1) {
    fail(
      `hosted service stopped ${String(count('hosted:stop'))} times; the failsafe firing ` +
        'during deactivate must not run cleanup twice',
      markers
    );
  }
  if (count('deactivate:end') !== 1) {
    fail('deactivate() did not run to completion exactly once', markers);
  }
  process.stdout.write(
    'confirmed: cleanup ran exactly once and deactivate() completed, ' +
      'despite the failsafe firing during it\n'
  );

  // The webview view lifecycle. Whether closing the sidebar tears the webview
  // down is the workbench's decision and could differ by version or window
  // state, so a second resolve is reported rather than required — failing on it
  // would make this lane flaky for a reason that is not the framework's. What
  // IS required: if a second incarnation did appear, the first one's channel
  // must be closed. Otherwise every show/hide cycle leaks one.
  if (index('view:resolve:1') === -1) {
    fail('the declared webview view was never resolved by the real host', markers);
  }
  const report = markers.find((entry) => entry.startsWith('view:report:'));
  if (index('view:resolve:2') === -1) {
    process.stdout.write(
      `note: this host kept one webview view incarnation across hide/show (${String(report)})\n`
    );
  } else if (report === 'view:report:2:closed') {
    process.stdout.write(
      'confirmed: hiding the view ended its incarnation and the framework ' +
        "closed that incarnation's RPC channel\n"
    );
  } else {
    fail(
      "a second view incarnation was resolved but the first one's RPC channel is still " +
        `open, so each show/hide cycle leaks one (${String(report)})`,
      markers
    );
  }

  // The tree view's change-event bridge. `createTreeView` reads the provider's
  // `onDidChangeTreeData`, which the adapter serves from an emitter fed by a
  // subscription on the source; both are adapter-owned and must go with the
  // view. The fixture's source counts the subscriptions it hands out and the
  // ones it gets back, so an adapter that forgets to unsubscribe shows up as
  // `taken 1, released 0` — which is exactly what 4.0.0 did.
  const tree = markers.find((entry) => entry.startsWith('tree:subscription:'));
  if (tree === undefined) {
    fail('the tree source never reported its change-event subscriptions', markers);
  }
  const [, , taken, released] = tree.split(':');
  if (taken !== '1' || released !== '1') {
    fail(
      `tree change-event subscription: taken ${taken}, released ${released}; ` +
        'the adapter must release exactly what it took',
      markers
    );
  }
  process.stdout.write(
    'confirmed: the tree change-event subscription was released with the view\n'
  );

  // The in-host test asserts what a declared tree view does when it is driven;
  // the marker is how this side knows it got that far.
  if (index('tree:driven') === -1) {
    fail('the declared tree view was never driven through its token', markers);
  }
  process.stdout.write(
    'confirmed: a declared tree view goes to a nested row, reports the selection and opens again\n'
  );

  if (index('tasks:driven') === -1) {
    fail('the declared webview view was never driven through its token', markers);
  }
  process.stdout.write(
    'confirmed: a declared webview view is opened, hidden with its content, taken away and filled in anew\n'
  );
  if (index('messages:heard') === -1) {
    fail('no page was ever sent a message right after its HTML', markers);
  }
  process.stdout.write(
    'confirmed: messages sent right after the HTML reach the page once it has loaded, in order\n'
  );
  if (index('panel:driven') === -1) {
    fail('the webview panel was never driven after it was opened', markers);
  }
  process.stdout.write(
    'confirmed: a panel opened beside an editor is renamed, moved and closed from its handle\n'
  );
  if (index('wizard:driven') === -1) {
    fail('no wizard was ever taken back a step in the pickers of VS Code', markers);
  }
  process.stdout.write(
    'confirmed: a step of a wizard that is shown again has the row and the ticks it was left with\n'
  );
  if (index('log:opened') === -1) {
    fail("the extension's log was never opened through the LogChannel service", markers);
  }
  process.stdout.write(
    "confirmed: the extension's log is opened in the Output panel, with the lines written to it\n"
  );

  // The fixture has a storage listener throw. That the write went on is part of
  // what `activate` returned; where the error went is only in VS Code's own log.
  const logs = join(scratch, 'user-data', 'logs');
  const hostLog = readdirSync(logs, { recursive: true }).find((name) =>
    name.endsWith('exthost.log')
  );
  if (
    hostLog === undefined ||
    !readFileSync(join(logs, hostLog), 'utf8').includes('fixture: a storage listener threw')
  ) {
    fail(`the error of a listener did not reach the log of VS Code (${String(hostLog)})`, markers);
  }
  process.stdout.write(
    'confirmed: a write went on when a storage listener threw, and VS Code logged the error\n'
  );

  // The timeline provider behind a raw registration. The in-host test has
  // already seen VS Code refuse a second provider under its id; after the stop
  // pipeline the fixture registers under that id again, which VS Code allows
  // only once the first registration is gone.
  const timeline = markers.find((entry) => /^timeline:(?:released|held)/u.test(entry));
  if (timeline !== 'timeline:released') {
    fail(
      'the timeline provider registered through a raw registration was still held by ' +
        `VS Code after the extension stopped (${String(timeline)})`,
      markers
    );
  }
  process.stdout.write(
    'confirmed: VS Code held the timeline provider while the extension ran and ' +
      'released it when the extension stopped\n'
  );
  process.stdout.write(
    index('timeline:asked') === -1
      ? 'note: the Timeline view did not ask the provider in this run\n'
      : 'observed: the Timeline view asked the provider for a timeline\n'
  );

  // The in-host test compares the Workspace service's answers with VS Code's
  // and throws on a difference; the marker is how this side knows it ran.
  const workspaceReport = markers.find((entry) => entry.startsWith('workspace:report:'));
  if (workspaceReport === undefined) {
    fail('the Workspace service was never compared with VS Code', markers);
  }
  process.stdout.write(
    `confirmed: the Workspace service answered as VS Code did ${workspaceReport.slice('workspace:report:'.length)}\n`
  );

  // Likewise for the documents the Editors service loads, shows and creates:
  // the in-host test throws on a difference, and the marker says it ran.
  const documentsReport = markers.find((entry) => entry.startsWith('documents:report:'));
  if (documentsReport === undefined) {
    fail("the Editors service's documents were never checked against VS Code", markers);
  }
  process.stdout.write(
    `confirmed: the Editors service loaded, showed and created documents as VS Code does ${documentsReport.slice('documents:report:'.length)}\n`
  );

  // And for the events it reports, with the batches a declared editor watcher
  // was handed for them. The marker also carries what is recorded rather than
  // required: whether a move between two editors passed through no editor.
  const eventsReport = markers.find((entry) => entry.startsWith('events:report:'));
  if (eventsReport === undefined) {
    fail("the Editors service's events were never checked against VS Code", markers);
  }
  process.stdout.write(
    'confirmed: the Editors service reported documents and editors in the order the ' +
      'editor fake does, and the declared watcher left out changes without text and the ' +
      `Output channel ${eventsReport.slice('events:report:'.length)}\n`
  );

  // What a settings change answers about one key. The in-host test throws when
  // a written key is not the one the change is about, when a question with a
  // scope is not narrowed to it, or when a key VS Code named did not reach the
  // listener, the watch and the cached read. The marker carries the things
  // that are VS Code's own: whether it read a key out of a section written as
  // one object, which keys it named when two that share a prefix changed at
  // once, and what it answered for the section when a key of a neighbouring
  // section was listed first.
  const settingsReport = markers.find((entry) => entry.startsWith('settings:report:'));
  if (settingsReport === undefined) {
    fail('what a settings change answers about one key was never checked against VS Code', markers);
  }
  const settings = JSON.parse(settingsReport.slice('settings:report:'.length));
  process.stdout.write(
    'confirmed: a settings change was about the key that was written and no other, ' +
      'and under a scope only where what the key reads moved\n'
  );
  process.stdout.write(
    settings.objectRead
      ? 'confirmed: a key written through its section as one object counted as changed ' +
          `(VS Code named ${JSON.stringify(settings.objectNamedByPlatform)} of the keys)\n`
      : 'note: this host reported no change for a section written as one object\n'
  );
  process.stdout.write(
    `observed: of two keys that share a prefix, ${JSON.stringify(settings.pairMoved)} moved at ` +
      `once and VS Code named ${JSON.stringify(settings.pairNamedByPlatform)}\n`
  );
  process.stdout.write(
    settings.neighbourNamed
      ? 'confirmed: a key listed after a key of a neighbouring section reached the listener, ' +
          'the watch and the cached read (asked about the section itself, VS Code answered ' +
          `${JSON.stringify(settings.neighbourSectionByPlatform)})\n`
      : 'note: this host reported no change for a key written beside a key of a neighbouring section\n'
  );

  // Which tab a shown document got. The in-host test throws when a document
  // shown to stay got a preview tab, or one shown as a preview did not get one.
  // The marker carries what is VS Code's own about a document with unsaved
  // changes: the tab it got when a preview was asked for, and whether one that
  // was loaded and never shown got an editor anyway.
  const tabsReport = markers.find((entry) => entry.startsWith('tabs:report:'));
  if (tabsReport === undefined) {
    fail('the tab a shown document gets was never checked against VS Code', markers);
  }
  const tabs = JSON.parse(tabsReport.slice('tabs:report:'.length));
  process.stdout.write(
    tabs.previewsOn
      ? 'confirmed: a document shown as a preview got a preview tab, and one shown to stay got a tab that stays\n'
      : 'note: this host has preview editors turned off, so only the tab that stays was checked\n'
  );
  process.stdout.write(
    'observed: a new document that starts with text, shown as a preview, got ' +
      `${tabs.unsavedAsPreview === true ? 'a preview tab' : tabs.unsavedAsPreview === false ? 'a tab that stays' : 'no tab'}\n`
  );
  process.stdout.write(
    'observed: a new document that starts with text, loaded and never shown, had ' +
      `${tabs.loadedTabAtOnce ? 'a tab at once' : 'no tab at first'} and ` +
      `${tabs.loadedTabAfter === null ? 'none 3000 ms later' : `one ${String(tabs.loadedTabAfter)} ms later`}; ` +
      `an empty one had ${tabs.emptyTabAfter === null ? 'none after 1500 ms' : `one ${String(tabs.emptyTabAfter)} ms later`}\n`
  );

  // The in-host test writes through the Clipboard service and compares what
  // the service and VS Code read back; the marker is how this side knows a
  // run that was asked to drive the clipboard did.
  if (!driveClipboard) {
    process.stdout.write(
      'note: the system clipboard was left alone (VSCODE_EXT_KIT_CLIPBOARD=1 drives it)\n'
    );
  } else if (index('clipboard:round-trip') === -1) {
    fail('the Clipboard service was never driven against the system clipboard', markers);
  } else {
    process.stdout.write(
      'confirmed: the Clipboard service and VS Code read back what the other wrote ' +
        'to the system clipboard\n'
    );
  }

  process.stdout.write(`extension host contract OK (VS Code ${version})\n`);
} finally {
  // On Windows a process that VS Code leaves behind holds its files for a moment
  // after VS Code has exited, and a folder that is held cannot be removed.
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10 });
}
