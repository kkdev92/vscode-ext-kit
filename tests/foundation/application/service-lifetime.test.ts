import { expect, it } from 'vitest';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import { Operations, type OperationsService } from '../../../src/foundation/operations/service.js';
import { Clipboard, type ClipboardService } from '../../../src/capabilities/clipboard/clipboard.js';
import { serviceToken } from '../../../src/foundation/services/token.js';

const cmd = defineCommandContract<readonly [], void>({ id: 'sample.run' });
it('refuses new work on retained Operations after stop', async () => {
  let retained: OperationsService | undefined;
  const mod = defineModule('test', (m) => {
    m.commands.handle(cmd, {
      inject: { ops: Operations },
      execute: (_c, _a, { ops }) => {
        retained = ops;
      },
    });
  });
  const host = createTestHost({ plan: compileApplication({ name: 'A', modules: [mod] }) });
  await host.start();
  await host.application.commands.execute(cmd);
  expect(await retained!.run('ok', () => 7)).toBe(7);
  await host.stop();
  let ran = false;
  await expect(
    retained!.run('late', () => {
      ran = true;
    })
  ).rejects.toThrow();
  expect(ran).toBe(false);
  expect(host.events.at(-1)).toBe('application.stopped');
});
it('overrides a declared singleton', async () => {
  const Custom = serviceToken<string>('test.own');
  const mod = defineModule('test', (m) => {
    m.services.singleton(Custom, () => 'production');
    m.commands.handle(cmd, {
      inject: { value: Custom },
      execute: (_c, _a, { value }) => {
        expect(value).toBe('fake');
      },
    });
  });
  const host = createTestHost({
    plan: compileApplication({ name: 'A', modules: [mod] }),
    configureServices: (s) => s.replaceSingleton(Custom, () => 'fake'),
  });
  await host.start();
  try {
    await host.application.commands.execute(cmd);
  } finally {
    await host.stop();
  }
});
it('overrides the framework Clipboard for one host only', async () => {
  let received: ClipboardService | undefined;
  const mock: ClipboardService = {
    readText: () => Promise.resolve('fake'),
    writeText: () => Promise.resolve(),
  };
  const mod = defineModule('test', (m) => {
    m.commands.handle(cmd, {
      inject: { cb: Clipboard },
      execute: (_c, _a, { cb }) => {
        received = cb;
      },
    });
  });
  const plan = compileApplication({ name: 'Sample', modules: [mod] });
  const host = createTestHost({
    plan,
    configureServices: (s) => s.replaceSingleton(Clipboard, () => mock),
  });
  await host.start();
  try {
    await host.application.commands.execute(cmd);
  } finally {
    await host.stop();
  }
  expect(received).toBe(mock);
  const next = createTestHost({ plan });
  await next.start();
  try {
    await next.application.commands.execute(cmd);
    expect(received).not.toBe(mock);
  } finally {
    await next.stop();
  }
});
