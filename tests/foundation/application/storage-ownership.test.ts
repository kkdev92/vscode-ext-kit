import { expect, it } from 'vitest';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineStorage } from '../../../src/capabilities/storage/definition.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import { describePlan } from '../../../src/foundation/application/describe.js';

const cmd = defineCommandContract<readonly [], string>({ id: 'sample.run' });

function declare(primary: string, legacyKeys: string[], scope: 'global' | 'workspace' = 'global') {
  const store = defineStorage({ key: primary, scope, defaultValue: '', legacyKeys });
  return defineModule(primary, (module) => {
    module.storage.add(store);
  });
}

it.each([false, true])('reserves primary keys before legacy keys, reversed order %s', (reverse) => {
  const modules = [declare('recent', ['active']), declare('active', [])];
  if (reverse) modules.reverse();
  expect(() => compileApplication({ name: 'Sample', modules })).toThrow(/active/);
});

it('rejects two owners of the same legacy key', () => {
  const modules = [declare('recent', ['old']), declare('active', ['old'])];
  expect(() => compileApplication({ name: 'Sample', modules })).toThrow(/old/);
});

it('rejects a primary key listed as its own legacy key', () => {
  expect(() =>
    compileApplication({ name: 'Sample', modules: [declare('active', ['active'])] })
  ).toThrow(/active/);
});

it('allows the same name in the other scope', () => {
  const modules = [declare('recent', ['active']), declare('active', [], 'workspace')];
  expect(compileApplication({ name: 'Sample', modules }).storage).toHaveLength(2);
});

it('keeps deletion and inspection bound to the originally declared keys', async () => {
  const keys = ['old'];
  const recent = defineStorage({ key: 'recent', defaultValue: '', legacyKeys: keys });
  const active = defineStorage({ key: 'active', defaultValue: '' });
  const module = defineModule('sample', (m) => {
    m.storage.add(recent);
    m.storage.add(active);
    m.commands.handle(cmd, {
      inject: { recent: recent.token, active: active.token },
      execute: async (_context, _args, stores) => {
        await stores.active.set('KEEP');
        expect(stores.active.get()).toBe('KEEP');
        await stores.recent.delete();
        return stores.active.get();
      },
    });
  });
  const plan = compileApplication({ name: 'Sample', modules: [module] });
  keys.push('active');
  const host = createTestHost({ plan });
  await host.start();
  try {
    expect(await host.application.commands.execute(cmd)).toBe('KEEP');
    expect(describePlan(plan).storage[0]?.legacyKeys).toEqual(['old']);
  } finally {
    await host.stop();
  }
});

it('copies the migration table without freezing user functions', () => {
  const original = () => 'first';
  const migrations = { 1: original };
  const storage = defineStorage({ key: 'sample', defaultValue: '', version: 2, migrations });
  migrations[1] = () => 'second';
  expect(storage.migrations?.[1]).toBe(original);
  expect(Object.isFrozen(storage.migrations)).toBe(true);
  expect(Object.isFrozen(original)).toBe(false);
});
