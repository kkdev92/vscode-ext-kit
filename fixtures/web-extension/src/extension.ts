import * as vscode from 'vscode';

import {
  Editors,
  Workspace,
  defineCommandContract,
  defineExtension,
  defineModule,
  defineSettings,
  s,
  setting,
} from '../../../dist/index.js';
import type { TextRange, WatchedUri } from '../../../dist/index.js';

const Probe = defineCommandContract<readonly [], string>({
  id: 'extKitWebFixture.probe',
  title: 'Probe',
});

const EventReport = defineCommandContract<readonly [], string>({
  id: 'extKitWebFixture.eventReport',
  title: 'Event Report',
});

/** The last segment of a document's path: how the event report names it. */
const nameOf = (uri: { readonly path: string }): string => uri.path.split('/').at(-1) ?? uri.path;

/** Every batch the declared editor watcher was handed, oldest first. */
const watched: string[][] = [];

const WorkspaceReport = defineCommandContract<readonly [WatchedUri], string>(
  { id: 'extKitWebFixture.workspaceReport', title: 'Workspace Report' },
  { args: s.tuple([s.uri()]) }
);

const DocumentReport = defineCommandContract<readonly [WatchedUri], string>(
  { id: 'extKitWebFixture.documentReport', title: 'Document Report' },
  { args: s.tuple([s.uri()]) }
);

const WebSettings = defineSettings({
  section: 'extKitWebFixture',
  values: {
    enabled: setting.boolean({ default: true, scope: 'resource' }),
  },
});

/** Recorded in-process; the worker has no filesystem to write markers to. */
const trace: string[] = [];

/**
 * What the test sees as `extension.exports`.
 *
 * VS Code exposes whatever `activate()` *returns*, not the module's exports, so
 * the trace has to be handed back explicitly.
 */
export interface FixtureExports {
  readonly trace: readonly string[];
}

const fixtureModule = defineModule('fixture', (module): undefined => {
  module.settings.add(WebSettings);

  // A provider for the Timeline view, which the framework has no declaration
  // for, registered through a raw registration. The test checks that the
  // worker's host holds it.
  module.raw.register({
    id: 'fixture.timeline',
    bind: ({ registrations }): undefined => {
      registrations.own(
        vscode.workspace.registerTimelineProvider('extKitWebFixture.timeline', 'Ext Kit Web', '*', {
          provideTimeline: () => ({ items: [new vscode.TimelineItem('fixture entry', 0)] }),
        })
      );
      return undefined;
    },
  });

  module.commands.handle(Probe, {
    inject: { settings: WebSettings.token },
    execute: (context, _args, { settings }) => {
      trace.push(`command:${String(settings.read().get('enabled'))}`);
      return context.id;
    },
  });

  module.hostedServices.add({
    id: 'fixture.service',
    start: () => {
      trace.push('hosted:start');
    },
    stop: () => {
      trace.push('hosted:stop');
    },
  });

  // What the Workspace service answers about a resource, for the test to set
  // beside what VS Code answers itself.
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

  // What the Editors service answers about a document it makes, shows and
  // edits, from inside a worker: the answers the desktop lane holds it to.
  // Nothing exists at `missing`.
  module.commands.handle(DocumentReport, {
    inject: { editors: Editors },
    execute: async (_context, [missing], { editors }) => {
      const editor = await editors.show(
        { content: 'one\ntwo\n', languageId: 'markdown' },
        { preview: false }
      );
      const document = editor.document;
      const created = {
        scheme: document.uri.scheme,
        isUntitled: document.isUntitled,
        isDirty: document.isDirty,
        languageId: document.languageId,
        version: document.version,
        secondLine: document.line(1),
        activeIsCreated: editors.active?.document === document,
        sameByUri: editors.document(document.uri) === document,
        sameAgain: (await editors.openDocument(document.uri)) === document,
        listed: editors.documents().includes(document),
      };

      await editor.edit([
        { range: document.rangeOfOffsets(0, 0), text: '<' },
        { range: document.rangeOfOffsets(3, 3), text: '>' },
      ]);
      const afterEdit = { version: document.version, firstLine: document.line(0) };
      const emptyApplied = await editor.edit([{ range: document.rangeOfOffsets(0, 0), text: '' }]);
      const afterEmpty = { applied: emptyApplied, version: document.version };

      let missingOpen = 'resolved';
      try {
        await editors.openDocument(missing);
      } catch (error) {
        missingOpen = error instanceof Error ? error.message : String(error);
      }

      return JSON.stringify({
        created,
        afterEdit,
        afterEmpty,
        missingOpen,
        createdUri: document.uri.toString(),
      });
    },
  });

  // An editor watcher, for the test to see that batches are delivered in a
  // worker: the quiet window they wait for is a timer, and here the timers are
  // the browser's.
  module.editorWatchers.add({
    id: 'fixture.follow',
    events: ['open', 'change', 'close'],
    handle: (_context, events) => {
      watched.push(events.map((event) => `${event.type} ${nameOf(event.document.uri)}`));
    },
  });

  // What the Editors service reports about a document that is made, edited,
  // selected in and given another language, from inside a worker, with the
  // batches the watcher above was handed for it: the order the desktop lane
  // holds it to.
  module.commands.handle(EventReport, {
    inject: { editors: Editors },
    execute: async (_context, _args, { editors }) => {
      const log: string[] = [];
      const span = (range: TextRange): string =>
        `${String(range.start.line)}:${String(range.start.character)}-` +
        `${String(range.end.line)}:${String(range.end.character)}`;
      const subscriptions = [
        editors.onDidChangeSelection(({ editor, selections, kind }) => {
          log.push(
            `selection ${nameOf(editor.document.uri)} ${String(kind)} ` +
              selections.map(span).join(',')
          );
        }),
        editors.onDidOpenDocument((document) => {
          log.push(
            `open ${nameOf(document.uri)} ${document.languageId} v${String(document.version)} ` +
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
            `change ${nameOf(document.uri)} v${String(document.version)} ` +
              `dirty=${String(document.isDirty)} ${String(reason)} [${spans.join(' | ')}]`
          );
        }),
        editors.onDidCloseDocument((document) => {
          log.push(
            `close ${nameOf(document.uri)} ${document.languageId} ` +
              `closed=${String(document.isClosed)}`
          );
        }),
      ];
      // Until nothing has been reported and no batch delivered for a while.
      const settle = async (): Promise<void> => {
        let seen = -1;
        for (let round = 0; round < 20 && seen !== log.length + watched.length; round += 1) {
          seen = log.length + watched.length;
          await new Promise<void>((resolve) => setTimeout(resolve, 350));
        }
      };

      try {
        await settle();
        const batchesBefore = watched.length;

        const editor = await editors.show({ content: 'one\ntwo\n' }, { preview: false });
        const document = editor.document;
        await editor.edit([
          { range: document.rangeOfOffsets(0, 0), text: '<' },
          { range: document.rangeOfOffsets(3, 3), text: '>' },
        ]);
        // 'two', on the second line of `<one>`, `two`.
        const before = log.length;
        editor.select(document.rangeOfOffsets(6, 9));
        const reportedBeforeReturn = log.length !== before;
        await settle();

        const platform = vscode.window.activeTextEditor?.document;
        if (platform?.uri.toString() !== document.uri.toString()) {
          throw new Error(
            `the shown document is not the active one: ${String(platform?.uri.toString())}`
          );
        }
        await vscode.languages.setTextDocumentLanguage(platform, 'markdown');
        await settle();

        const name = nameOf(document.uri);
        return JSON.stringify({
          name,
          lines: log.filter((line) => line.split(' ')[1] === name),
          batches: watched.slice(batchesBefore),
          reportedBeforeReturn,
        });
      } finally {
        for (const subscription of subscriptions) {
          subscription.dispose();
        }
      }
    },
  });

  return undefined;
});

const app = defineExtension({ name: 'Ext Kit Web Fixture', modules: [fixtureModule] });

export async function activate(context: vscode.ExtensionContext): Promise<FixtureExports> {
  trace.push('activate:start');
  await app.activate(context);
  trace.push('activate:end');
  return { trace };
}

export function deactivate(): Promise<void> {
  trace.push('deactivate:start');
  return app.deactivate();
}
