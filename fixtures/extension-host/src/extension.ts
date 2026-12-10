import * as vscode from 'vscode';

import {
  Editors,
  Workspace,
  defineCommandContract,
  defineExtension,
  defineModule,
} from '../../../dist/index.js';
import type { ManagedWebview, WatchedUri } from '../../../dist/index.js';
import { mark } from './markers.js';

const Probe = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.probe',
  title: 'Probe',
});

const GroupedEdit = defineCommandContract<readonly [], boolean>({
  id: 'extKitFixture.groupedEdit',
});

const EditReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.editReport',
  title: 'Edit Report',
});

const ViewReport = defineCommandContract<readonly [], string>({
  id: 'extKitFixture.viewReport',
  title: 'View Report',
});

const WorkspaceReport = defineCommandContract<readonly [WatchedUri], string>({
  id: 'extKitFixture.workspaceReport',
  title: 'Workspace Report',
});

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

/**
 * The id the timeline provider is registered under. VS Code refuses a second
 * provider under an id that is still registered, which is how both the driver
 * and `deactivate` can tell whether the first one is held.
 */
const TIMELINE_PROVIDER = 'extKitFixture.timeline';

const fixtureModule = defineModule('fixture', (module): undefined => {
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
      });
    },
  });

  return undefined;
});

const app = defineExtension({ name: 'Ext Kit Fixture', modules: [fixtureModule] });

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // A subscription of our own, to observe when VS Code disposes
  // context.subscriptions relative to deactivate().
  context.subscriptions.push({
    dispose: () => {
      mark('subscription:dispose');
    },
  });

  mark('activate:start');
  await app.activate(context);
  mark('activate:end');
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
