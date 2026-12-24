/**
 * Unit contract for what a map of tokens has to hold.
 *
 * The types refuse everything else, and plain JavaScript and `any` let it
 * through. These cases pin that the error names who injects what and says what
 * to write instead: before a module exists, and not as a token that nothing
 * registers. A token that is `undefined` belongs in `undefined-declarations`.
 */
import { describe, expect, it } from 'vitest';

import { defineSecret, defineStorage } from '../../../src/capabilities/storage/definition.js';
import {
  defineLanguageStatusItem,
  defineStatusBarItem,
} from '../../../src/capabilities/ui/definition.js';
import { defineTreeView } from '../../../src/capabilities/views/definition.js';
import { defineWebviewView } from '../../../src/capabilities/views/webview/definition.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ServiceMap, ServiceToken } from '../../../src/foundation/services/token.js';
import { serviceToken } from '../../../src/foundation/services/token.js';
import { defineSettings, setting } from '../../../src/foundation/settings/definition.js';
import { s } from '../../../src/capabilities/core/schema.js';

const Refresh = defineCommandContract({ id: 'sample.refresh' });

/** What plain JavaScript passes where the types ask for a token. */
const asToken = (value: unknown): ServiceToken<unknown> => value as ServiceToken<unknown>;

const moduleInjecting = (value: unknown): (() => unknown) => {
  const inject: ServiceMap = { thing: asToken(value) };
  return () =>
    defineModule('projects', (module) => {
      module.commands.handle(Refresh, { inject, execute: () => undefined });
    });
};

const DECLARATIONS = {
  settings: defineSettings({
    section: 'sample',
    values: { on: setting.boolean({ default: true }) },
  }),
  storage: defineStorage({ key: 'sample.recent', schema: s.number(), defaultValue: 0 }),
  'a secret': defineSecret({ key: 'sample.token', schema: s.string() }),
  'a status bar item': defineStatusBarItem({ id: 'sample.status', text: 'Idle' }),
  'a language status item': defineLanguageStatusItem({
    id: 'sample.language',
    name: 'Sample',
    selector: 'plaintext',
    text: 'Idle',
  }),
  'a tree view': defineTreeView({ id: 'sample.tree' }),
  'a webview view': defineWebviewView({ id: 'sample.page' }),
};

describe('what a map of tokens holds', () => {
  it.each(Object.entries(DECLARATIONS))('asks for the token of %s', (_name, declaration) => {
    expect(moduleInjecting(declaration)).toThrow(
      'Command "sample.refresh" in module "projects" injects "thing", which is a declaration. ' +
        'Inject its token instead: add `.token`.'
    );
    expect(moduleInjecting(declaration.token)).not.toThrow();
  });

  it.each([
    ['a command contract', Refresh],
    ['a class', class Index {}],
    ['a name', 'sample.index'],
    ['null', null],
  ])('says that %s is not a token', (_name, value) => {
    expect(moduleInjecting(value)).toThrow(
      'Command "sample.refresh" in module "projects" injects "thing", which is not a service ' +
        'token. Inject the one that the service is registered under.'
    );
  });

  it('looks at the ambient set of a module and at what the extension API injects', () => {
    const { settings } = DECLARATIONS;

    expect(() =>
      defineModule('projects', { uses: { settings: asToken(settings) } }, () => undefined)
    ).toThrow('Module "projects" lists "settings" in `uses`, which is a declaration.');
    expect(() =>
      compileApplication({
        name: 'Sample',
        modules: [],
        exportDependencies: { settings: asToken(settings) },
      })
    ).toThrow('The API of "Sample" injects "settings", which is a declaration.');
  });

  it('leaves a token alone, whoever made it', () => {
    expect(moduleInjecting(serviceToken('sample.index'))).not.toThrow();
    // Two copies of the package do not share a class, so a token is known by its id.
    expect(moduleInjecting({ id: 'sample.index' })).not.toThrow();
  });
});
