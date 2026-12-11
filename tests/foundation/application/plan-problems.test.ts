/**
 * Definition-time unit test for everything `compileApplication` reports. No
 * Host is started. One application breaks every rule the compiler checks, and
 * the whole list of problems is compared as data: the code, the subject, the
 * module and the message of each, in the order they are reported.
 *
 * This suite changes when a declaration kind or a rule is added. A new kind
 * that takes an id or injects services belongs in the application below, so
 * that its duplicate and its unregistered dependency are reported too.
 */
import { describe, expect, it } from 'vitest';

import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { PreflightError } from '../../../src/foundation/internal/errors.js';
import type { PreflightProblem } from '../../../src/foundation/internal/errors.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import { serviceToken } from '../../../src/foundation/services/token.js';
import { defineSettings, setting } from '../../../src/foundation/settings/definition.js';
import { defineSecret, defineStorage } from '../../../src/capabilities/storage/definition.js';
import {
  defineLanguageStatusItem,
  defineStatusBarItem,
} from '../../../src/capabilities/ui/definition.js';

/** A token no module registers. */
const Missing = serviceToken<object>('sample.missing');

const Open = defineCommandContract({ id: 'sample.open' });
const Format = defineCommandContract({ id: 'sample.format' });

/** Everything `first` declares once, `second` declares again. */
const first = defineModule('first', (module): undefined => {
  module.commands.handle(Open, () => undefined);
  module.hostedServices.add({ id: 'sample.worker', start: () => undefined });
  module.settings.add(
    defineSettings({ section: 'sample', values: { limit: setting.number({ default: 1 }) } })
  );
  module.storage.add(defineStorage<string>({ key: 'recent', scope: 'global', defaultValue: '' }));
  module.secrets.add(defineSecret({ key: 'sample.token' }));
  module.fileWatchers.add({ id: 'sample.watcher', patterns: '**/*.md', handle: () => undefined });
  module.editorWatchers.add({ id: 'sample.follow', events: ['save'], handle: () => undefined });
  module.statusBar.add(defineStatusBarItem({ id: 'sample.status', text: 'Idle' }));
  module.languageStatus.add(
    defineLanguageStatusItem({
      id: 'sample.lint',
      selector: { language: 'markdown' },
      name: 'Lint',
      text: 'Clean',
    })
  );
  module.treeViews.add({ id: 'sample.tree', resolveProvider: () => ({}) });
  module.webviews.addView({ id: 'sample.view', resolve: () => undefined });
  module.webviews.restorePanel({ viewType: 'sample.panel', restore: () => undefined });
  module.raw.register({ id: 'sample.raw', bind: (): undefined => undefined });
  return undefined;
});

const second = defineModule('second', (module): undefined => {
  // The same ids again, each injecting a token nothing registers.
  module.commands.handleTextEditor(Open, {
    inject: { missing: Missing },
    execute: () => undefined,
  });
  module.commands.handle(Format, { inject: { missing: Missing }, execute: () => undefined });
  module.hostedServices.add({
    id: 'sample.worker',
    inject: { missing: Missing },
    start: () => undefined,
  });
  module.hostedServices.add({ id: 'sample.idle' });
  module.settings.add(
    defineSettings({ section: 'sample', values: { depth: setting.number({ default: 2 }) } })
  );
  module.storage.add(defineStorage<string>({ key: 'recent', scope: 'global', defaultValue: '' }));
  module.storage.add(
    defineStorage<string>({ key: 'draft', scope: 'workspace', syncable: true, defaultValue: '' })
  );
  module.secrets.add(defineSecret({ key: 'sample.token' }));
  module.fileWatchers.add({
    id: 'sample.watcher',
    patterns: '**/*.md',
    inject: { missing: Missing },
    handle: () => undefined,
  });
  module.editorWatchers.add({
    id: 'sample.follow',
    events: ['save'],
    inject: { missing: Missing },
    handle: () => undefined,
  });
  module.statusBar.add(defineStatusBarItem({ id: 'sample.status', text: 'Idle' }));
  module.languageStatus.add(
    defineLanguageStatusItem({
      id: 'sample.lint',
      selector: { language: 'markdown' },
      name: 'Lint',
      text: 'Clean',
    })
  );
  module.treeViews.add({
    id: 'sample.tree',
    inject: { missing: Missing },
    resolveProvider: () => ({}),
  });
  module.webviews.addView({
    id: 'sample.view',
    inject: { missing: Missing },
    resolve: () => undefined,
  });
  module.webviews.restorePanel({
    viewType: 'sample.panel',
    inject: { missing: Missing },
    restore: () => undefined,
  });
  module.raw.register({
    id: 'sample.raw',
    inject: { missing: Missing },
    bind: (): undefined => undefined,
  });
  return undefined;
});

/**
 * A third declaration, and the rules that hold for the first declaration only:
 * a repeat is reported against the module that declared the id first, and it
 * is reported as a repeat and nothing else.
 */
const third = defineModule('third', (module): undefined => {
  module.commands.handle(Open, () => undefined);
  module.hostedServices.add({ id: 'sample.worker', start: () => undefined });
  // Empty as well as repeated.
  module.hostedServices.add({ id: 'sample.idle' });
  // Syncable in a workspace as well as repeated.
  module.storage.add(
    defineStorage<string>({ key: 'draft', scope: 'workspace', syncable: true, defaultValue: '' })
  );
  // The same key in the other scope is a different value.
  module.storage.add(
    defineStorage<string>({ key: 'recent', scope: 'workspace', defaultValue: '' })
  );
  return undefined;
});

/** The four ways a service graph is wrong. */
const Clock = serviceToken<object>('graph.clock');
const Index = serviceToken<object>('graph.index');
const Cache = serviceToken<object>('graph.cache');
const Session = serviceToken<object>('graph.session');
const Store = serviceToken<object>('graph.store');
const graph = defineModule('graph', (module): undefined => {
  module.services.singleton(Clock, () => ({}));
  module.services.singleton(Clock, () => ({}));
  module.services.singleton(Index, { inject: { cache: Cache }, create: () => ({}) });
  module.services.singleton(Cache, { inject: { index: Index }, create: () => ({}) });
  module.services.transient(Session, () => ({}));
  module.services.singleton(Store, {
    inject: { session: Session, missing: Missing },
    create: () => ({}),
  });
  return undefined;
});

const repeated = defineModule('repeated', (): undefined => undefined);

function problemsOf(compile: () => unknown): readonly PreflightProblem[] {
  try {
    compile();
  } catch (error) {
    if (error instanceof PreflightError) {
      return error.problems;
    }
    throw error;
  }
  throw new Error('The application compiled.');
}

describe('compileApplication problems', () => {
  it('reports every definition-time problem as data, in a fixed order', () => {
    const problems = problemsOf(() =>
      compileApplication({
        name: 'sample',
        modules: [first, second, third, graph, repeated, repeated],
      })
    );

    expect(problems).toEqual([
      {
        code: 'MODULE_DUPLICATE',
        subject: 'repeated',
        moduleId: 'repeated',
        message: 'Module "repeated" is registered more than once.',
      },
      {
        code: 'FILE_WATCHER_DUPLICATE',
        subject: 'sample.watcher',
        moduleId: 'second',
        message: 'File watcher "sample.watcher" is registered more than once.',
      },
      {
        code: 'EDITOR_WATCHER_DUPLICATE',
        subject: 'sample.follow',
        moduleId: 'second',
        message: 'Editor watcher "sample.follow" is registered more than once.',
      },
      {
        code: 'STATUS_BAR_ITEM_DUPLICATE',
        subject: 'sample.status',
        message: 'Status bar item "sample.status" is registered more than once.',
      },
      {
        code: 'LANGUAGE_STATUS_ITEM_DUPLICATE',
        subject: 'sample.lint',
        message: 'Language status item "sample.lint" is registered more than once.',
      },
      {
        code: 'TREE_VIEW_DUPLICATE',
        subject: 'sample.tree',
        moduleId: 'second',
        message: 'Tree view "sample.tree" is registered more than once.',
      },
      {
        code: 'WEBVIEW_RESTORER_DUPLICATE',
        subject: 'sample.panel',
        moduleId: 'second',
        message: 'Webview panel restorer "sample.panel" is registered more than once.',
      },
      {
        code: 'WEBVIEW_VIEW_DUPLICATE',
        subject: 'sample.view',
        moduleId: 'second',
        message: 'Webview view "sample.view" is registered more than once.',
      },
      {
        code: 'STORAGE_KEY_DUPLICATE',
        subject: 'recent',
        message: 'Storage key "recent" (global) is registered more than once.',
      },
      {
        code: 'STORAGE_SYNCABLE_WORKSPACE',
        subject: 'draft',
        message:
          'Storage key "draft" declares syncable but is workspace-scoped; workspaceState is never synced.',
      },
      {
        code: 'STORAGE_KEY_DUPLICATE',
        subject: 'draft',
        message: 'Storage key "draft" (workspace) is registered more than once.',
      },
      {
        code: 'SECRET_KEY_DUPLICATE',
        subject: 'sample.token',
        message: 'Secret key "sample.token" is registered more than once.',
      },
      {
        code: 'RAW_REGISTRATION_DUPLICATE',
        subject: 'sample.raw',
        moduleId: 'second',
        message: 'Raw registration "sample.raw" is registered more than once.',
      },
      {
        code: 'SETTINGS_SECTION_DUPLICATE',
        subject: 'sample',
        message: 'Settings section "sample" is registered more than once.',
      },
      {
        code: 'COMMAND_HANDLER_CONFLICT',
        subject: 'sample.open',
        moduleId: 'third',
        message:
          'Command "sample.open" has handlers in both "first" and "third". VS Code allows only one handler per command id.',
      },
      {
        code: 'COMMAND_HANDLER_CONFLICT',
        subject: 'sample.open',
        moduleId: 'second',
        message:
          'Command "sample.open" has handlers in both "first" and "second". VS Code allows only one handler per command id.',
      },
      {
        code: 'HOSTED_SERVICE_DUPLICATE',
        subject: 'sample.worker',
        moduleId: 'second',
        message: 'Hosted service "sample.worker" is registered in both "first" and "second".',
      },
      {
        code: 'HOSTED_SERVICE_EMPTY',
        subject: 'sample.idle',
        moduleId: 'second',
        message: 'Hosted service "sample.idle" declares no start, run or stop.',
      },
      {
        code: 'HOSTED_SERVICE_DUPLICATE',
        subject: 'sample.worker',
        moduleId: 'third',
        message: 'Hosted service "sample.worker" is registered in both "first" and "third".',
      },
      {
        code: 'HOSTED_SERVICE_DUPLICATE',
        subject: 'sample.idle',
        moduleId: 'third',
        message: 'Hosted service "sample.idle" is registered in both "second" and "third".',
      },
      {
        code: 'SERVICE_DUPLICATE',
        subject: 'graph.clock',
        moduleId: 'graph',
        message: 'Service "graph.clock" is registered twice (by "graph" and "graph").',
      },
      {
        code: 'SERVICE_CAPTIVE_DEPENDENCY',
        subject: 'graph.store',
        moduleId: 'graph',
        path: ['graph.store', 'graph.session'],
        message:
          'Singleton "graph.store" depends on transient "graph.session" as "session". The transient would be captured for the application\'s lifetime.',
      },
      {
        code: 'SERVICE_MISSING_DEPENDENCY',
        subject: 'graph.store',
        moduleId: 'graph',
        message:
          'Service "graph.store" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'SERVICE_CIRCULAR_DEPENDENCY',
        subject: 'graph.index',
        moduleId: 'graph',
        path: ['graph.index', 'graph.cache', 'graph.index'],
        message: 'Circular service dependency: graph.index -> graph.cache -> graph.index.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Command "sample.format" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Command "sample.open" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Hosted service "sample.worker" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Raw registration "sample.raw" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'File watcher "sample.watcher" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Editor watcher "sample.follow" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Tree view "sample.tree" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Webview view "sample.view" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
      {
        code: 'DEPENDENCY_UNREGISTERED',
        subject: 'sample.missing',
        moduleId: 'second',
        message:
          'Webview panel restorer "sample.panel" in module "second" depends on "sample.missing" as "missing", but nothing registers that token.',
      },
    ]);
  });
});
