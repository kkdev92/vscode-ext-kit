/**
 * Unit contract for a declaration that is `undefined` when a module reads it.
 *
 * The types exclude it, and a bundler produces it: of two files that import
 * each other, the one that runs first reads what the other has not declared
 * yet. These cases pin that the error names the module and the declaration,
 * because the stack of a bundle does not. What preflight says about a token
 * that exists and is not registered belongs in the plan suites.
 */
import { describe, expect, it } from 'vitest';

import type { defineSecret, defineStorage } from '../../../src/capabilities/storage/definition.js';
import type { TreeViewDefinition } from '../../../src/capabilities/views/definition.js';
import type { WebviewViewDefinition } from '../../../src/capabilities/views/webview/definition.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type {
  ModuleBuilder,
  ModuleDefinition,
} from '../../../src/foundation/modules/definition.js';
import { serviceToken } from '../../../src/foundation/services/token.js';
import type { defineSettings } from '../../../src/foundation/settings/definition.js';

/** What an import from a file that has not run yet looks like to the types. */
const notYet = <T>(): T => undefined as T;

const Refresh = defineCommandContract({ id: 'sample.refresh' });
const Index = serviceToken<object>('sample.index');
const inject = { index: notYet<typeof Index>() };

const CASES: readonly {
  readonly name: string;
  readonly declare: (module: ModuleBuilder) => void;
  readonly says: string;
}[] = [
  {
    name: 'a token a command injects',
    declare: (module) => {
      module.commands.handle(Refresh, { inject, execute: () => undefined });
    },
    says: 'Command "sample.refresh" in module "projects" injects "index", which is undefined.',
  },
  {
    name: 'a token a text editor command injects',
    declare: (module) => {
      module.commands.handleTextEditor(Refresh, { inject, execute: () => undefined });
    },
    says: 'Text editor command "sample.refresh" in module "projects" injects "index", which is undefined.',
  },
  {
    name: 'a token a service injects',
    declare: (module) => {
      module.services.singleton(Index, { inject, create: () => ({}) });
    },
    says: 'Service "sample.index" in module "projects" injects "index", which is undefined.',
  },
  {
    name: 'a token a hosted service injects',
    declare: (module) => {
      module.hostedServices.add({ id: 'warmup', inject, start: () => undefined });
    },
    says: 'Hosted service "warmup" in module "projects" injects "index", which is undefined.',
  },
  {
    name: 'a token a tree view injects',
    declare: (module) => {
      module.treeViews.add({ id: 'sample.tree', inject, resolveProvider: () => undefined });
    },
    says: 'Tree view "sample.tree" in module "projects" injects "index", which is undefined.',
  },
  {
    name: 'a tree view declared elsewhere',
    declare: (module) => {
      module.treeViews.add(notYet<TreeViewDefinition>(), { provider: notYet<() => never>() });
    },
    says: 'A tree view added to module "projects" is undefined.',
  },
  {
    name: 'a webview view declared elsewhere',
    declare: (module) => {
      module.webviews.addView(notYet<WebviewViewDefinition>(), { resolve: () => undefined });
    },
    says: 'A webview view added to module "projects" is undefined.',
  },
  {
    name: 'the contract of a command',
    declare: (module) => {
      module.commands.handle(notYet<typeof Refresh>(), () => undefined);
    },
    says: 'A command contract handled in module "projects" is undefined.',
  },
  {
    name: 'the handler of a command',
    declare: (module) => {
      module.commands.handle(Refresh, notYet<() => undefined>());
    },
    says: 'The handler of command "sample.refresh" in module "projects" is undefined.',
  },
  {
    name: 'the token of a service',
    declare: (module) => {
      module.services.singleton(notYet<typeof Index>(), () => ({}));
    },
    says: 'The token of a service in module "projects" is undefined.',
  },
  {
    name: 'the factory of a service',
    declare: (module) => {
      module.services.transient(Index, notYet<() => object>());
    },
    says: 'The factory of service "sample.index" in module "projects" is undefined.',
  },
  {
    name: 'a settings definition',
    declare: (module) => {
      module.settings.add(notYet<ReturnType<typeof defineSettings>>());
    },
    says: 'A settings definition added to module "projects" is undefined.',
  },
  {
    name: 'a storage definition',
    declare: (module) => {
      module.storage.add(notYet<ReturnType<typeof defineStorage>>());
    },
    says: 'A storage definition added to module "projects" is undefined.',
  },
  {
    name: 'a secret definition',
    declare: (module) => {
      module.secrets.add(notYet<ReturnType<typeof defineSecret>>());
    },
    says: 'A secret definition added to module "projects" is undefined.',
  },
  {
    name: 'a status bar item',
    declare: (module) => {
      module.statusBar.add(notYet());
    },
    says: 'A status bar item added to module "projects" is undefined.',
  },
  {
    name: 'a language status item',
    declare: (module) => {
      module.languageStatus.add(notYet());
    },
    says: 'A language status item added to module "projects" is undefined.',
  },
];

describe('a declaration that is undefined', () => {
  it.each(CASES)('names the module and the declaration for $name', ({ declare, says }) => {
    expect(() =>
      defineModule('projects', (module): undefined => {
        declare(module);
        return undefined;
      })
    ).toThrow(says);
  });

  it('names the key for a token in `uses`', () => {
    expect(() =>
      defineModule(
        'projects',
        { uses: { index: notYet<typeof Index>() } },
        (): undefined => undefined
      )
    ).toThrow('Module "projects" lists "index" in `uses`, which is undefined.');
  });

  it('counts the modules, which have no name to give when one is undefined', () => {
    const first = defineModule('first', (): undefined => undefined);

    expect(() =>
      compileApplication({ name: 'Sample', modules: [first, notYet<ModuleDefinition>()] })
    ).toThrow('Module 2 of 2 in "Sample" is undefined.');
  });

  it('names the key for a token the extension API injects', () => {
    expect(() =>
      compileApplication({
        name: 'Sample',
        modules: [],
        exportDependencies: { index: notYet<typeof Index>() },
      })
    ).toThrow('The API of "Sample" injects "index", which is undefined.');
  });

  it('says what usually causes it', () => {
    expect(() =>
      compileApplication({ name: 'Sample', modules: [notYet<ModuleDefinition>()] })
    ).toThrow(
      'Files that import each other are the usual cause: one of them runs before the other ' +
        'has declared it.'
    );
  });
});
