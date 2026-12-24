import * as vscode from 'vscode';

import {
  BaseTreeDataProvider,
  Clipboard,
  Commands,
  Editors,
  LogChannel,
  SettingsTarget,
  TreeItemCollapsible,
  Webviews,
  Workspace,
  defineCommandContract,
  defineExtension,
  defineModule,
  defineSettings,
  defineStorage,
  defineTreeView,
  defineWebviewView,
  quickpickStep,
  s,
  serviceToken,
  setting,
  toPickItem,
} from '../../../dist/index.js';
import type {
  EditorWatcherEvent,
  ManagedWebview,
  OpenDocument,
  SettingsScope,
  TextRange,
  TreeItemData,
  WatchedUri,
} from '../../../dist/index.js';
import { mark } from './markers.js';

const Probe = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.probe',
  title: 'Probe',
});

const GroupedEdit = defineCommandContract<readonly [], boolean>({
  id: 'extKitFixture.groupedEdit',
});

const ClipboardReport = defineCommandContract<readonly [write?: string], string>({
  id: 'extKitFixture.clipboardReport',
  title: 'Clipboard Report',
});

const EditReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.editReport',
  title: 'Edit Report',
});

const ViewReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.viewReport',
  title: 'View Report',
});

const TreeReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.treeReport',
  title: 'Tree Report',
});

/** A webview view the extension drives, which is contributed only while a context key is set. */
const Tasks = defineWebviewView({ id: 'extKitFixture.tasks', enableScripts: true });

const TasksReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.tasksReport',
  title: 'Tasks Report',
});

const MessageReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.messageReport',
  title: 'Message Report',
});

const PanelReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.panelReport',
  title: 'Panel Report',
});

const LogReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.logReport',
  title: 'Log Report',
});

const WizardReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.wizardReport',
  title: 'Wizard Report',
});

const WorkspaceReport = defineCommandContract<readonly [WatchedUri], string>(
  { id: 'extKitFixture.workspaceReport', title: 'Workspace Report' },
  { args: s.tuple([s.uri()]) }
);

const DocumentReport = defineCommandContract<readonly [WatchedUri, WatchedUri], string>(
  { id: 'extKitFixture.documentReport', title: 'Document Report' },
  { args: s.tuple([s.uri(), s.uri()]) }
);

const EventReport = defineCommandContract<readonly [WatchedUri], string>(
  { id: 'extKitFixture.eventReport', title: 'Event Report' },
  { args: s.tuple([s.uri()]) }
);

const SettingsReport = defineCommandContract<readonly [WatchedUri, WatchedUri], string>(
  { id: 'extKitFixture.settingsReport', title: 'Settings Report' },
  { args: s.tuple([s.uri(), s.uri()]) }
);

const ShownTab = defineCommandContract<
  readonly [WatchedUri | string, boolean | null, boolean],
  string
>({
  id: 'extKitFixture.shownTab',
  title: 'Shown Tab',
});

const SETTINGS_SECTION = 'extKitFixture.settings';

const FixtureSettings = defineSettings({
  section: SETTINGS_SECTION,
  values: {
    tone: setting.string({ default: 'plain', scope: 'language-overridable' }),
    // Shares a string prefix with `tone`, and is another key.
    toneExtra: setting.string({ default: 'plain' }),
    limit: setting.number({ default: 1, scope: 'resource' }),
  },
});

const SETTINGS_KEYS = ['tone', 'toneExtra', 'limit'] as const;

/**
 * What a document is called in the event report: the last segment of its path,
 * or `output` for a channel of the Output panel, whose path names the
 * extension and the channel.
 */
const nameOf = (document: OpenDocument): string =>
  document.uri.scheme === 'output'
    ? 'output'
    : (document.uri.path.split('/').at(-1) ?? document.uri.path);

/** One entry of a batch as text: its kind, and the document it is about. */
function describeWatched(event: EditorWatcherEvent): string {
  if (event.type === 'active') {
    return `active ${event.editor === undefined ? 'none' : nameOf(event.editor.document)}`;
  }
  if (event.type === 'selection') {
    return `selection ${nameOf(event.editor.document)}`;
  }
  return `${event.type} ${nameOf(event.document)}`;
}

/** Every batch the declared editor watcher was handed, oldest first. */
const watched: string[][] = [];

/** One entry per incarnation of the webview view, oldest first. */
const channels: {
  request(method: string, params: unknown, options?: unknown): Promise<unknown>;
}[] = [];

/**
 * How many change-event subscriptions the tree source handed out, and how many
 * came back. The framework takes one per view to bridge the plain event into a
 * `vscode.Event`; whether it releases it again is what the driver checks.
 *
 * Deliberately not a `BaseTreeDataProvider`: that class clears every listener
 * in its own `dispose()`, which would hide an adapter that forgot to
 * unsubscribe. This source keeps its listeners, so only a released
 * subscription counts.
 */
const treeSubscriptions = { taken: 0, released: 0 };

const treeSource = {
  getTreeItem: (element: { id: string }): { id: string; label: string } => ({
    id: element.id,
    label: element.id,
  }),
  getChildren: (): { id: string }[] => [{ id: 'row' }],
  onDidChangeTreeData: (
    _listener: (element: { id: string } | undefined) => void
  ): { dispose(): void } => {
    treeSubscriptions.taken += 1;
    return {
      dispose: (): void => {
        treeSubscriptions.released += 1;
      },
    };
  },
};

const PARENT: TreeItemData = {
  id: 'parent',
  label: 'parent',
  collapsibleState: TreeItemCollapsible.Collapsed,
};
const CHILD: TreeItemData = { id: 'parent/child', label: 'child' };

/** Rows two deep. Whether it can name a row's parent is the driver's to say. */
class NestedRows extends BaseTreeDataProvider<TreeItemData> {
  knowsParents = false;

  getRoots(): TreeItemData[] {
    return [PARENT];
  }

  getChildrenOf(row: TreeItemData): TreeItemData[] {
    return row.id === PARENT.id ? [CHILD] : [];
  }

  override getParentOf(row: TreeItemData): TreeItemData | undefined {
    return this.knowsParents && row.id === CHILD.id ? PARENT : undefined;
  }
}

const Nested = defineTreeView({ id: 'extKitFixture.nested' });
const Rows = serviceToken<NestedRows>('extKitFixture.nestedRows');

/** Waits for something the workbench reports in its own time. */
async function within(ms: number, happened: () => boolean): Promise<boolean> {
  for (const until = Date.now() + ms; Date.now() < until;) {
    if (happened()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return happened();
}

/**
 * The id the timeline provider is registered under. VS Code refuses a second
 * provider under an id that is still registered, which is how both the driver
 * and `deactivate` can tell whether the first one is held.
 */
const TIMELINE_PROVIDER = 'extKitFixture.timeline';

const previousNames = ['fixture.previous'];
// Both live in the workspace's state, since they are written one after the other
// while the extension starts. VS Code reports a change to `globalState` to every
// window some 0.2 s later, the one that made it included, and what it reports
// replaces all that the extension has there: a value saved in between is lost.
const Recent = defineStorage({
  key: 'fixture.recent',
  scope: 'workspace',
  legacyKeys: previousNames,
  defaultValue: '',
});
const Active = defineStorage({ key: 'fixture.active', scope: 'workspace', defaultValue: '' });
/** Written once, so that what VS Code reports is what is there. */
const Everywhere = defineStorage({ key: 'fixture.everywhere', scope: 'global', defaultValue: '' });
const fixtureModule = defineModule('fixture', (module): undefined => {
  module.storage.add(Recent);
  module.storage.add(Active);
  module.storage.add(Everywhere);
  // A provider for the Timeline view. The framework has no declaration for
  // one, so it is a raw registration: something the framework owns without
  // modelling. Whether VS Code holds it while the extension runs, and lets go
  // of it once the extension has stopped, is for the real host to say.
  module.raw.register({
    id: 'fixture.timeline',
    bind: ({ registrations }): undefined => {
      registrations.own(
        vscode.workspace.registerTimelineProvider(TIMELINE_PROVIDER, 'Ext Kit Fixture', 'file', {
          provideTimeline: () => {
            mark('timeline:asked');
            return { items: [new vscode.TimelineItem('fixture entry', 0)] };
          },
        })
      );
      return undefined;
    },
  });

  module.commands.handle(GroupedEdit, {
    inject: { editors: Editors },
    execute: (_context, _args, { editors }) => {
      const editor = editors.active;
      if (editor === undefined) return false;
      const atStart = editor.rangeOfOffsets(0, 0);
      return editor.editStages([() => [{ range: atStart, text: 'kit' }], () => []]);
    },
  });

  // What becomes of a batch of edits is VS Code's to decide, and the editor
  // fake copies the answer. Each batch here goes through the framework's editor
  // to the real one; the driver holds the report to the same strings the fake
  // is held to.
  module.commands.handle(EditReport, {
    inject: { editors: Editors },
    execute: async (_context, _args, { editors }) => {
      const editor = editors.active;
      if (editor === undefined) return 'no editor';
      const at = (offset: number) => editor.rangeOfOffsets(offset, offset);
      const fill = (text: string) =>
        editor.edit([{ range: editor.rangeOfOffsets(0, editor.text().length), text }]);

      // Edits that meet at one position: two inserts at the start, and an
      // insert at either end of a replaced span.
      await fill('abcdef');
      await editor.edit([
        { range: at(0), text: 'A' },
        { range: at(0), text: 'B' },
        { range: at(2), text: '<' },
        { range: editor.rangeOfOffsets(2, 4), text: 'X' },
        { range: at(4), text: '>' },
      ]);
      const touching = editor.text();

      // The same insert at the start of a replaced span, listed after it.
      await fill('abcdef');
      await editor.edit([
        { range: editor.rangeOfOffsets(2, 4), text: 'X' },
        { range: at(2), text: '<' },
      ]);
      const insertListedAfterReplace = editor.text();

      // An insert inside a replaced span.
      await fill('abcdef');
      let overlapping: string;
      try {
        const applied = await editor.edit([
          { range: editor.rangeOfOffsets(0, 3), text: 'X' },
          { range: at(1), text: 'Y' },
        ]);
        overlapping = `resolved ${String(applied)}`;
      } catch (error) {
        overlapping = error instanceof Error ? error.message : String(error);
      }
      const afterOverlapping = editor.text();

      await fill('');
      return JSON.stringify({ touching, insertListedAfterReplace, overlapping, afterOverlapping });
    },
  });

  module.commands.handle(Probe, (context) => {
    mark('command:invoked');
    // Returned across the real extension-host boundary so the driver can check
    // that a handler's value reaches `executeCommand`.
    return context.id;
  });

  module.hostedServices.add({
    id: 'fixture.service',
    start: () => {
      mark('hosted:start');
    },
    stop: () => {
      mark('hosted:stop');
    },
  });

  // A tree view backed by a source that does its own listener bookkeeping, so
  // the driver can tell whether the adapter released the subscription it took.
  module.treeViews.add({
    id: 'extKitFixture.tree',
    resolveProvider: () => treeSource,
  });

  // A tree view the extension drives. Which rows can be gone to, and what the
  // view reports back, are VS Code's to decide.
  module.services.singleton(Rows, () => new NestedRows());
  module.treeViews.add(Nested, { inject: { rows: Rows }, provider: ({ rows }) => rows });
  module.commands.handle(TreeReport, {
    inject: { rows: Rows, list: Nested.token, commands: Commands },
    execute: async (_context, _args, { rows, list, commands }) => {
      // A row the view has not shown, from a provider that cannot place it.
      const refused = await list.reveal(CHILD).then(
        () => 'resolved',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      );
      rows.knowsParents = true;
      await list.reveal(CHILD, { focus: true });
      const selected = await within(5000, () => list.selection.length > 0);
      const selection = list.selection.map((row) => row.id);
      const visible = await within(5000, () => list.visible);

      const reported: boolean[] = [];
      const subscription = list.onDidChangeVisibility((now) => reported.push(now));
      await commands.execute('workbench.action.closeSidebar');
      const hidden = await within(5000, () => !list.visible);
      await list.show({ preserveFocus: true });
      const shownAgain = await within(5000, () => list.visible);
      subscription.dispose();
      return JSON.stringify({
        refused,
        selected,
        selection,
        visible,
        hidden,
        shownAgain,
        reported,
      });
    },
  });

  // A declared webview view, from before the user has opened it to after it was
  // taken away and brought back. Its page counts how often it was loaded, in the
  // state VS Code keeps for it, and says when it has.
  const asked: { state: unknown; signal: AbortSignal; loads: number }[] = [];
  module.webviews.addView(Tasks, {
    resolve: (content, _injected, { state, signal }) => {
      const request = { state: state ?? null, signal, loads: 0 };
      asked.push(request);
      content.onMessage(() => {
        request.loads += 1;
      });
      content.setHtml(
        `<!doctype html><html lang="en"><body><p>${String(asked.length)}</p><script>
          const vscode = acquireVsCodeApi();
          vscode.setState({ loads: (vscode.getState()?.loads ?? 0) + 1 });
          vscode.postMessage('loaded');
        </script></body></html>`
      );
    },
  });
  module.commands.handle(TasksReport, {
    inject: { view: Tasks.token },
    execute: async (_context, _args, { view }) => {
      const contribute = (shown: boolean): Thenable<unknown> =>
        vscode.commands.executeCommand('setContext', 'extKitFixture.showTasks', shown);
      const reported: boolean[] = [];
      const subscription = view.onDidChangeVisibility((visible) => reported.push(visible));
      try {
        const before = [view.current === undefined, view.visible];
        view.patch({ title: 'Ext Kit Tasks (2)', badge: { value: 2, tooltip: '2 tasks' } });

        await contribute(true);
        await view.show({ preserveFocus: true });
        const opened = await within(5000, () => view.visible && asked[0]?.loads === 1);
        const first = view.current;

        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        const hidden = await within(5000, () => !view.visible);
        const keptItsContent = first !== undefined && view.current === first;
        const arrived = await first?.post('while hidden');
        await view.show();
        const loadedAgain = await within(5000, () => view.visible && asked[0]?.loads === 2);

        await contribute(false);
        const takenAway = await within(5000, () => view.current === undefined && !view.visible);
        const aborted = asked[0]?.signal.aborted;
        // Nothing to check first, and kept for the next content.
        view.patch({ description: 'back' });

        await contribute(true);
        await view.show();
        const back = await within(5000, () => view.visible && asked[1]?.loads === 1);
        return JSON.stringify({
          before,
          opened,
          hidden,
          keptItsContent,
          arrived,
          loadedAgain,
          takenAway,
          aborted,
          back,
          another: view.current !== first,
          states: asked.map(({ state }) => state),
          reported,
        });
      } finally {
        subscription.dispose();
        await contribute(false);
      }
    },
  });

  // What becomes of a message to a page that has not loaded yet. An extension that
  // gives a panel its HTML and says right after what to show there relies on VS Code
  // to keep it until the page listens. The page here sends back what reaches it.
  module.commands.handle(MessageReport, {
    inject: { webviews: Webviews },
    execute: async (_context, _args, { webviews }) => {
      const panel = webviews.openPanel({
        viewType: 'extKitFixture.messages',
        title: 'Ext Kit Messages',
        enableScripts: true,
        preserveFocus: true,
      });
      const heard: unknown[] = [];
      panel.onMessage((message) => heard.push(message));
      panel.setHtml(
        `<!doctype html><html lang="en"><body><script>
          const vscode = acquireVsCodeApi();
          addEventListener('message', ({ data }) => vscode.postMessage(data.payload));
        </script></body></html>`
      );
      for (const payload of ['first', 'second', 'third']) {
        panel.rpc.emit('show', payload);
      }
      await within(5000, () => heard.length === 3);
      panel.dispose();
      return JSON.stringify(heard);
    },
  });

  // A panel, from opening it beside an editor to using it after it is closed.
  // What its tab says is read from the tabs of the window, not from the panel.
  module.commands.handle(PanelReport, {
    inject: { webviews: Webviews },
    execute: async (_context, _args, { webviews }) => {
      const labels = (): string[] =>
        vscode.window.tabGroups.all.flatMap((group) => group.tabs.map((tab) => tab.label));
      const panel = webviews.openPanel({
        viewType: 'extKitFixture.panel',
        title: 'Ext Kit Panel',
        icon: 'beaker',
        column: vscode.ViewColumn.Beside,
        preserveFocus: true,
      });
      const states: string[] = [];
      panel.onDidChangeViewState((state) => {
        states.push(`${String(state.active)} ${String(state.visible)} ${String(state.column)}`);
      });
      const columnAtOnce = panel.column ?? null;
      const opened = await within(5000, () => labels().includes('Ext Kit Panel'));
      // Opened beside an editor that kept the focus: placed, and not active.
      const beside = await within(5000, () => panel.column === 2 && !panel.active);

      panel.patch({ title: 'Ext Kit Panel (2)', icon: null });
      const renamed = await within(5000, () => labels().includes('Ext Kit Panel (2)'));
      panel.reveal(vscode.ViewColumn.One);
      const moved = await within(5000, () => panel.column === 1 && panel.active && panel.visible);

      panel.dispose();
      const gone = await within(5000, () => !labels().includes('Ext Kit Panel (2)'));
      panel.patch({ title: 'Late' });
      let reveal = 'returned';
      try {
        panel.reveal();
      } catch (error) {
        reveal = error instanceof Error ? error.message : String(error);
      }
      return JSON.stringify({
        columnAtOnce,
        opened,
        beside,
        renamed,
        moved,
        gone,
        closed: [panel.active, panel.visible, panel.column ?? null],
        reveal,
        reported: states.length > 0,
      });
    },
  });

  // A wizard that goes back, in the pickers of VS Code. What a step is given of
  // before is set on its picker after the rows, and the answer is what says
  // whether VS Code took it: a step that is shown again is sent an Enter and
  // nothing else, so it answers with what was highlighted or ticked by then.
  module.commands.handle(WizardReport, async ({ ask }) => {
    const shown: string[] = [];
    const rowsOf = (step: string) => {
      shown.push(step);
      return ['a', 'b', 'c'].map((value) => toPickItem(value, { label: `${step} ${value}` }));
    };
    const running = ask
      .wizard()
      .step('one', quickpickStep({ items: () => rowsOf('one') }))
      // A list that comes late, which is given to a picker that is open already.
      .step(
        'several',
        quickpickStep({ canPickMany: true, items: () => Promise.resolve(rowsOf('several')) })
      )
      .step('last', quickpickStep({ items: () => rowsOf('last') }))
      // A step that takes no Enter would wait forever.
      .run({ title: 'Ext Kit Wizard', signal: AbortSignal.timeout(20_000) });

    const [enter, back, down, tick] = [
      'acceptSelectedQuickOpenItem',
      'quickInputBack',
      'quickOpenSelectNext',
      'quickPickManyToggle',
    ];
    const keys = [
      [down, enter],
      // No row of such a list is highlighted at first.
      [down, down, tick, enter],
      [back],
      [back],
      [enter],
      [enter],
      [enter],
    ];
    for (const [step, pressed] of keys.entries()) {
      await within(5000, () => shown.length > step);
      // VS Code takes what an extension sends in order. This lets the rows be sent.
      await new Promise((resolve) => setTimeout(resolve, 200));
      for (const key of pressed) {
        await vscode.commands.executeCommand(`workbench.action.${key}`);
      }
    }
    const result = await running;
    return JSON.stringify({ shown, answers: result.ok ? result.value : result.error });
  });

  // The extension's own log, opened in the Output panel. A channel showing there
  // is an editor to VS Code, so the window says whether it is, and a line
  // written beforehand says that it is this channel.
  module.commands.handle(LogReport, {
    inject: { channel: LogChannel },
    execute: async (context, _args, { channel }) => {
      const line = 'a line to know the log by';
      const showing = (): boolean =>
        vscode.window.visibleTextEditors.some(
          ({ document }) => document.uri.scheme === 'output' && document.getText().includes(line)
        );
      const closePanel = (): Thenable<unknown> =>
        vscode.commands.executeCommand('workbench.action.closePanel');

      context.logger.info(line);
      const before = showing();
      channel.show({ preserveFocus: true });
      const opened = await within(5000, showing);
      await closePanel();
      const closed = await within(5000, () => !showing());
      channel.show();
      const again = await within(5000, showing);
      await closePanel();
      return JSON.stringify({ before, opened, closed, again });
    },
  });

  // The framework gives each resolve its own RPC channel and closes it when
  // that incarnation ends, on the premise that VS Code re-resolves a view after
  // tearing it down. This measures the premise instead of assuming it — a fake
  // would agree with whatever the framework believes.
  //
  // MEASURED on 1.132.0 desktop: hiding the view does NOT end its incarnation.
  // Closing the sidebar and switching view containers both keep the same
  // webview, and the provider is asked once. So the per-incarnation teardown is
  // for the paths that do retire the pane, not for ordinary hide/show. The
  // driver reports what it saw and fails only if a second incarnation appears
  // while the first one's channel is still open.
  module.webviews.addView<ManagedWebview>({
    id: 'extKitFixture.sidebar',
    resolve: (view): undefined => {
      channels.push(view.rpc);
      mark(`view:resolve:${String(channels.length)}`);
      view.setHtml(
        `<!doctype html><html lang="en"><body>incarnation ${String(channels.length)}</body></html>`
      );
      return undefined;
    },
  });

  // Reports what the real host did to the view, from inside the extension where
  // the channels can actually be probed.
  module.commands.handle(ViewReport, async () => {
    const first = channels[0];
    if (first === undefined) {
      return 'never-resolved';
    }
    // A live channel would simply wait — nothing in the page answers — so the
    // timeout is how "still open" is told apart from "closed".
    const outcome = await first.request('ping', undefined, { timeoutMs: 250 }).then(
      () => 'answered',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    );
    return `${String(channels.length)}:${/disposed/iu.test(outcome) ? 'closed' : 'open'}`;
  });

  // What the Clipboard service reads, after writing the text it was given if
  // it was given any. The driver calls this only when asked to: the clipboard
  // belongs to whoever started the run.
  module.commands.handle(ClipboardReport, {
    inject: { clipboard: Clipboard },
    execute: async (_context, [write], { clipboard }) => {
      if (write !== undefined) {
        await clipboard.writeText(write);
      }
      return clipboard.readText();
    },
  });

  // What the Workspace service answers about a resource, for the driver to
  // set beside what VS Code answers itself.
  module.commands.handle(WorkspaceReport, {
    inject: { workspace: Workspace },
    execute: (_context, [uri], { workspace }) => {
      const folders = workspace.folders();
      const first = folders[0];
      return JSON.stringify({
        folders: folders.map(
          (folder) => `${String(folder.index)}:${folder.name}:${folder.uri.toString()}`
        ),
        folderOf: workspace.folderOf(uri)?.name ?? null,
        relativePath: workspace.relativePath(uri),
        withName: workspace.relativePath(uri, true),
        withoutName: workspace.relativePath(uri, false),
        folderItself: first === undefined ? null : workspace.relativePath(first.uri),
        trusted: workspace.isTrusted(),
        agentManaged: workspace.isAgentManaged(),
      });
    },
  });

  // What the Editors service answers about documents: loading one, showing
  // it, what an edit does to its version, and making one from text. Which
  // object a document is, when its version moves and which editor counts as
  // active afterwards are VS Code's to decide, and the editor fake copies the
  // answers. `file` exists and is not open yet; nothing exists at `missing`.
  module.commands.handle(DocumentReport, {
    inject: { editors: Editors },
    execute: async (_context, [file, missing], { editors }) => {
      const failure = async (attempt: () => Promise<unknown>): Promise<string> => {
        try {
          await attempt();
          return 'resolved';
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      };
      const activeUri = (): string | null => editors.active?.document.uri.toString() ?? null;

      // The driver has just closed what covered its editor, and VS Code makes
      // the editor active again a moment after the cover is gone.
      await within(
        5000,
        () => ![undefined, 'output'].includes(editors.active?.document.uri.scheme)
      );
      const activeBefore = activeUri();
      const knownBefore = editors.document(file) !== undefined;
      const loaded = await editors.openDocument(file);
      const afterLoad = {
        activeUnchanged: activeUri() === activeBefore,
        sameByUri: editors.document(file) === loaded,
        sameAgain: (await editors.openDocument(file)) === loaded,
        listed: editors.documents().includes(loaded),
        version: loaded.version,
        isDirty: loaded.isDirty,
        isUntitled: loaded.isUntitled,
        isClosed: loaded.isClosed,
        lineCount: loaded.lineCount,
        secondLine: loaded.line(1),
      };

      // 'two', the second line of the file the driver wrote.
      const editor = await editors.show(loaded, {
        selection: loaded.rangeOfOffsets(4, 7),
        preview: false,
      });
      const afterShow = {
        sameDocument: editor.document === loaded,
        activeIsShown: editors.active?.document === loaded,
        selected: editor.selectedText(),
      };

      await editor.edit([
        { range: loaded.rangeOfOffsets(0, 0), text: '<' },
        { range: loaded.rangeOfOffsets(3, 3), text: '>' },
      ]);
      const afterEdit = {
        version: loaded.version,
        isDirty: loaded.isDirty,
        firstLine: loaded.line(0),
      };
      const emptyApplied = await editor.edit([{ range: loaded.rangeOfOffsets(0, 0), text: '' }]);
      const afterEmpty = { applied: emptyApplied, version: loaded.version };

      const report = await editors.show(
        { content: '# Report\n', languageId: 'markdown' },
        { preview: false }
      );
      const created = {
        scheme: report.document.uri.scheme,
        isUntitled: report.document.isUntitled,
        isDirty: report.document.isDirty,
        languageId: report.document.languageId,
        version: report.document.version,
        text: report.document.text(),
        activeIsCreated: editors.active?.document === report.document,
        listed: editors.documents().includes(report.document),
      };

      const back = await editors.show(file, { preserveFocus: true });
      const preserved = {
        sameDocument: back.document === loaded,
        activeIsShown: editors.active?.document === loaded,
      };

      return JSON.stringify({
        knownBefore,
        afterLoad,
        afterShow,
        afterEdit,
        afterEmpty,
        created,
        preserved,
        missingOpen: await failure(() => editors.openDocument(missing)),
        missingShow: await failure(() => editors.show(missing)),
        createdUri: report.document.uri.toString(),
      });
    },
  });

  // An editor watcher over every kind of event. What it is told depends on how
  // VS Code reports things: a channel of the Output panel is a document there,
  // and a document turning unsaved or saved is a change that carries no text.
  // The driver holds the batches to what the watcher is meant to leave out.
  module.editorWatchers.add({
    id: 'fixture.follow',
    events: ['active', 'selection', 'open', 'change', 'save', 'close'],
    handle: (_context, events) => {
      watched.push(events.map(describeWatched));
    },
  });

  // What the Editors service reports while a file is loaded, shown, edited,
  // saved and given another language, one step at a time: the events of each
  // step as they arrived, and the batches the watcher above was handed in it.
  // The order is VS Code's, and the editor fake copies it. `file` exists and is
  // not open yet.
  module.commands.handle(EventReport, {
    inject: { editors: Editors },
    execute: async (_context, [file], { editors }) => {
      const log: string[] = [];
      const span = (range: TextRange): string =>
        `${String(range.start.line)}:${String(range.start.character)}-` +
        `${String(range.end.line)}:${String(range.end.character)}`;
      const subscriptions = [
        editors.onDidChangeActive((editor) => {
          // What the service reads at that moment, beside what it was handed.
          const reads = editors.active;
          log.push(
            `active ${editor === undefined ? 'none' : nameOf(editor.document)} ` +
              `(reads ${reads === undefined ? 'none' : nameOf(reads.document)})`
          );
        }),
        editors.onDidChangeSelection(({ editor, selections, kind }) => {
          log.push(
            `selection ${nameOf(editor.document)} ${String(kind)} ${selections.map(span).join(',')}`
          );
        }),
        editors.onDidOpenDocument((document) => {
          log.push(
            `open ${nameOf(document)} ${document.languageId} v${String(document.version)} ` +
              `closed=${String(document.isClosed)}`
          );
        }),
        editors.onDidChangeDocument(({ document, changes, reason }) => {
          const spans = changes.map(
            (change) =>
              `${String(change.rangeOffset)}+${String(change.rangeLength)}:` +
              `${JSON.stringify(change.text)}@${span(change.range)}`
          );
          log.push(
            `change ${nameOf(document)} v${String(document.version)} ` +
              `dirty=${String(document.isDirty)} ${String(reason)} [${spans.join(' | ')}]`
          );
        }),
        editors.onDidSaveDocument((document) => {
          log.push(
            `save ${nameOf(document)} v${String(document.version)} ` +
              `dirty=${String(document.isDirty)}`
          );
        }),
        editors.onDidCloseDocument((document) => {
          log.push(
            `close ${nameOf(document)} ${document.languageId} closed=${String(document.isClosed)}`
          );
        }),
      ];

      // Until nothing has been reported and no batch delivered for a while. A
      // batch follows its last event by the watcher's quiet window, so one
      // round is never enough after a step that reported something.
      const settle = async (): Promise<void> => {
        let seen = -1;
        for (let round = 0; round < 20 && seen !== log.length + watched.length; round += 1) {
          seen = log.length + watched.length;
          await new Promise<void>((resolve) => setTimeout(resolve, 350));
        }
      };
      const steps: Record<string, { lines: string[]; batches: string[][] }> = {};
      const step = async <T>(name: string, act: () => T | PromiseLike<T>): Promise<T> => {
        const linesBefore = log.length;
        const batchesBefore = watched.length;
        const result = await act();
        await settle();
        steps[name] = { lines: log.slice(linesBefore), batches: watched.slice(batchesBefore) };
        return result;
      };

      try {
        // Whatever the driver did before this has been reported by now.
        await settle();

        const loaded = await step('load', () => editors.openDocument(file));
        const editor = await step('show', () => editors.show(loaded, { preview: false }));
        const platform = vscode.window.activeTextEditor?.document;
        if (platform?.uri.toString() !== file.toString()) {
          throw new Error(
            `the shown file is not the active one: ${String(platform?.uri.toString())}`
          );
        }

        // The first edit of a saved document, as one batch of two edits.
        await step('edit', () =>
          editor.edit([
            { range: loaded.rangeOfOffsets(0, 0), text: '<' },
            { range: loaded.rangeOfOffsets(3, 3), text: '>' },
          ])
        );
        // And an edit of one that already has unsaved changes.
        await step('again', () => editor.edit([{ range: loaded.rangeOfOffsets(0, 0), text: '!' }]));
        await step('undo', () => vscode.commands.executeCommand('undo'));
        await step('redo', () => vscode.commands.executeCommand('redo'));

        // 'two', on the second line of `!<one>`, `two`, `three`.
        let reportedBeforeReturn = false;
        await step('select', () => {
          const before = log.length;
          editor.select(loaded.rangeOfOffsets(7, 10));
          reportedBeforeReturn = log.length !== before;
        });
        await step('keyboard', () => vscode.commands.executeCommand('cursorRight'));

        await step('save', () => platform.save());
        await step('language', () =>
          vscode.languages.setTextDocumentLanguage(platform, 'markdown')
        );
        const sameAfterLanguage = editors.document(file) === loaded;

        const created = await step('create', () =>
          editors.show({ content: '# Report\n', languageId: 'markdown' }, { preview: false })
        );
        // From one editor to another.
        await step('back', () => editors.show(loaded));

        // A channel of the Output panel, shown and written to without taking
        // the focus.
        const channel = vscode.window.createOutputChannel('Ext Kit Fixture Events');
        try {
          await step('output', async () => {
            channel.show(true);
            await settle();
            channel.appendLine('one');
            channel.appendLine('two');
          });
        } finally {
          channel.dispose();
        }

        return JSON.stringify({
          steps,
          reportedBeforeReturn,
          sameAfterLanguage,
          createdUri: created.document.uri.toString(),
        });
      } finally {
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
      }
    },
  });

  // One document through the Editors service, for the driver to read back the
  // tab VS Code gave it. `target` is a location, or the text a new document
  // starts with; `preview` is passed on unless it is null; and with `shown`
  // false the document is loaded and nothing is asked to show it. Which tab a
  // document ends up in, and whether it gets one, is VS Code's to decide.
  module.commands.handle(ShownTab, {
    inject: { editors: Editors },
    execute: async (_context, [target, preview, shown], { editors }) => {
      const from = typeof target === 'string' ? { content: target } : target;
      if (!shown) {
        return (await editors.openDocument(from)).uri.toString();
      }
      const editor = await editors.show(from, preview === null ? {} : { preview });
      return editor.document.uri.toString();
    },
  });

  module.settings.add(FixtureSettings);

  // Which keys a change to the configuration names is VS Code's to say, and
  // what a change event answers about one key is built on it. Each step
  // changes the configuration one way and reports what the event answered,
  // what VS Code answered for the section and the same keys beside it, what a
  // watch on one key was handed, and what the keys read before and after.
  // `inside` is a resource in the workspace folder, and `settingsFile` that
  // folder's settings file, which does not exist yet.
  module.commands.handle(SettingsReport, {
    inject: { settings: FixtureSettings.token },
    execute: async (_context, [inside, settingsFile], { settings }) => {
      type Keys = (typeof SETTINGS_KEYS)[number][];
      const told: {
        section: boolean;
        keys: Keys;
        markdown: Keys;
        plaintext: Keys;
        inside: Keys;
      }[] = [];
      const platform: Keys[] = [];
      // What VS Code answered for the section itself, beside each entry above.
      const platformSection: boolean[] = [];
      const watched: unknown[] = [];
      const reads = (): Record<string, unknown> => ({
        tone: settings.read().get('tone'),
        toneInMarkdown: settings.read({ languageId: 'markdown' }).get('tone'),
        toneExtra: settings.read().get('toneExtra'),
        limit: settings.read({ resource: inside }).get('limit'),
      });
      const subscriptions = [
        settings.onDidChange((event) => {
          const keys = (scope?: SettingsScope): Keys =>
            SETTINGS_KEYS.filter((key) => event.affectsKey(key, scope));
          told.push({
            section: event.affects(),
            keys: keys(),
            markdown: keys({ languageId: 'markdown' }),
            plaintext: keys({ languageId: 'plaintext' }),
            inside: keys({ resource: inside }),
          });
        }),
        settings.watch('tone', undefined, (value) => {
          watched.push(value);
        }),
        // Asked about the keys as well as the section: VS Code can say no for
        // the section and yes for one of its keys.
        vscode.workspace.onDidChangeConfiguration((event) => {
          const section = event.affectsConfiguration(SETTINGS_SECTION);
          const named = SETTINGS_KEYS.filter((key) =>
            event.affectsConfiguration(`${SETTINGS_SECTION}.${key}`)
          );
          if (section || named.length > 0) {
            platform.push(named);
            platformSection.push(section);
          }
        }),
      ];

      const steps: Record<string, unknown> = {};
      const step = async (name: string, act: () => PromiseLike<unknown>): Promise<void> => {
        const toldBefore = told.length;
        const platformBefore = platform.length;
        const watchedBefore = watched.length;
        const before = reads();
        await act();
        // A change made by writing the settings file arrives once VS Code has
        // noticed the file, which is some time after the write returned.
        for (let round = 0; round < 40 && told.length === toldBefore; round += 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 500));
        steps[name] = {
          told: told.slice(toldBefore),
          platform: platform.slice(platformBefore),
          platformSection: platformSection.slice(platformBefore),
          watched: watched.slice(watchedBefore),
          before,
          after: reads(),
        };
      };
      const write = (content: Record<string, unknown>): PromiseLike<void> =>
        vscode.workspace.fs.writeFile(
          settingsFile as vscode.Uri,
          new TextEncoder().encode(JSON.stringify(content))
        );

      try {
        await step('key', () => settings.update('tone', 'loud', SettingsTarget.Global));
        await step('language', () =>
          settings.update('tone', 'soft', SettingsTarget.Global, { languageId: 'markdown' }, true)
        );
        // The section written as one object, the way a settings file allows.
        await step('object', () => write({ [SETTINGS_SECTION]: { limit: 7 } }));
        await step('cleared', () => write({}));
        // Two keys in one change, the longer of two that share a prefix first.
        await step('pair', () =>
          write({
            [`${SETTINGS_SECTION}.toneExtra`]: 'extra',
            [`${SETTINGS_SECTION}.tone`]: 'folder',
          })
        );
        await step('emptied', () => write({}));
        // A key of this section listed after a key of another section, whose
        // name is this section's with more characters on the end.
        await step('neighbour', () =>
          write({
            [`${SETTINGS_SECTION}Other.flag`]: true,
            [`${SETTINGS_SECTION}.tone`]: 'beside',
          })
        );
        return JSON.stringify(steps);
      } finally {
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
        // Left as it was found.
        await vscode.workspace.fs
          .delete(settingsFile as vscode.Uri)
          .then(undefined, () => undefined);
        await settings.update(
          'tone',
          undefined,
          SettingsTarget.Global,
          { languageId: 'markdown' },
          true
        );
        await settings.update('tone', undefined, SettingsTarget.Global);
      }
    },
  });

  return undefined;
});

let creations = 0;
const app = defineExtension({
  name: 'Ext Kit Fixture',
  modules: [fixtureModule],
  exports: {
    inject: { recent: Recent.token, active: Active.token, everywhere: Everywhere.token },
    create: async ({ recent, active, everywhere }) => {
      creations++;
      await active.set('retained');
      // A write is not failed by a listener that throws. The driver looks for the
      // error in what VS Code logged.
      everywhere.onDidChange(() => {
        throw new Error('fixture: a storage listener threw');
      });
      await everywhere.set('kept');
      const migrated = recent.get();
      // Writes queue behind the read's migration, including removal of the old key.
      await recent.set(migrated);
      await recent.delete();
      return { migrated, active: active.get(), everywhere: everywhere.get() };
    },
  },
});

export async function activate(context: vscode.ExtensionContext): Promise<unknown> {
  // A subscription of our own, to observe when VS Code disposes
  // context.subscriptions relative to deactivate().
  context.subscriptions.push({
    dispose: () => {
      mark('subscription:dispose');
    },
  });

  mark('activate:start');
  await context.workspaceState.update('fixture.previous', 'legacy');
  previousNames.push('fixture.active');
  const before = context.subscriptions.length;
  const [first, second] = await Promise.all([app.activate(context), app.activate(context)]);
  const subscriptions = context.subscriptions.length - before;
  mark('activate:end');
  return {
    ...first,
    shared: first === second,
    creations,
    subscriptions,
    legacyRemoved: context.workspaceState.get('fixture.previous') === undefined,
  };
}

export async function deactivate(): Promise<void> {
  mark('deactivate:start');
  await app.deactivate();
  // Measured after the stop pipeline settled: the view is gone, so the
  // subscription the adapter took on the source must be gone with it.
  mark(
    `tree:subscription:${String(treeSubscriptions.taken)}:${String(treeSubscriptions.released)}`
  );
  // Likewise for the timeline provider: its id is free again only if the stop
  // pipeline disposed the registration, and VS Code throws here if it did not.
  try {
    vscode.workspace
      .registerTimelineProvider(TIMELINE_PROVIDER, 'Ext Kit Fixture', 'file', {
        provideTimeline: () => undefined,
      })
      .dispose();
    mark('timeline:released');
  } catch (error) {
    mark(`timeline:held:${error instanceof Error ? error.message : String(error)}`);
  }
  // A real await, so "deactivate is awaited" is actually being tested rather
  // than accidentally satisfied by a synchronous return.
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  mark('deactivate:end');
}
