/**
 * `context.ask` on a real Test Host: what an operation asks closes when that
 * operation is cancelled, whoever cancels it and without a `signal` in the call.
 */
import { describe, expect, it, vi } from 'vitest';

import { toPickItem } from '../../../src/capabilities/ui/quick-input.js';
import { QuickInput } from '../../../src/capabilities/ui/quick-input-service.js';
import type { QuickInputService } from '../../../src/capabilities/ui/quick-input-service.js';
import { inputStep } from '../../../src/capabilities/ui/wizard.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { OperationContext } from '../../../src/foundation/operations/context.js';
import { Operations } from '../../../src/foundation/operations/service.js';
import type { OperationsService } from '../../../src/foundation/operations/service.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import type { ServiceOverrides, TestHost } from '../../../src/testing/test-host.js';

const Ask = defineCommandContract<readonly [], unknown>({ id: 'sample.ask' });

const kinds = [toPickItem('a', { label: 'A' }), toPickItem('b', { label: 'B' })];

/** A started host with one command, which asks as `ask` does. */
async function asking(
  ask: (context: OperationContext, operations: OperationsService) => unknown,
  configureServices?: (services: ServiceOverrides) => void
): Promise<{ host: TestHost; answer: Promise<unknown> }> {
  const module = defineModule('sample', (builder): undefined => {
    builder.commands.handle(Ask, {
      inject: { operations: Operations },
      execute: (context, _args, { operations }) => ask(context, operations),
    });
    return undefined;
  });
  const host = createTestHost({
    plan: compileApplication({ name: 'sample', modules: [module] }),
    configureServices,
  });
  await host.start();
  return { host, answer: host.application.commands.execute(Ask) };
}

/** Everything that was opened on the host, once there is as much as `count`. */
async function opened(
  host: TestHost,
  count = 1
): Promise<readonly { readonly disposed: boolean }[]> {
  await vi.waitFor(() => {
    expect(host.quickInput.quickPicks.length + host.quickInput.inputBoxes.length).toBe(count);
  });
  return [...host.quickInput.quickPicks, ...host.quickInput.inputBoxes];
}

describe('what context.ask opens', () => {
  it.each([
    ['one', (context: OperationContext) => context.ask.one(kinds)],
    ['many', (context: OperationContext) => context.ask.many(kinds, { title: 'Which?' })],
    ['text', (context: OperationContext) => context.ask.text({ prompt: 'Name' })],
  ])('closes with the application: %s', async (_name, ask) => {
    const { host, answer } = await asking(ask);
    const [widget] = await opened(host);

    await host.stop();

    // As after Escape, so that a handler has one case to deal with and not two.
    await expect(answer).resolves.toBeUndefined();
    expect(widget?.disposed).toBe(true);
  });

  it('closes with the application in a wizard, on any path it takes', async () => {
    const { host, answer } = await asking((context) =>
      context.ask
        .wizard()
        .step('name', inputStep({ prompt: 'Name' }))
        .branch(({ name }) =>
          // Built from the same service, as a step of its own would be.
          context.ask.wizard().step('kind', inputStep({ prompt: `Kind of ${name}` }))
        )
        .run({ title: 'New' })
    );
    await opened(host);
    host.quickInput.inputBoxes[0]?._type('x');
    host.quickInput.inputBoxes[0]?._accept();
    await opened(host, 2);
    expect(host.quickInput.inputBoxes[1]?.prompt).toBe('Kind of x');

    await host.stop();

    await expect(answer).resolves.toMatchObject({
      ok: false,
      cancelled: true,
      error: { atKey: 'kind', state: { name: 'x' } },
    });
  });

  it('closes when a task that asks runs out of time', async () => {
    const { host, answer } = await asking((_context, operations) =>
      operations.run('ask', (context) => context.ask.text({ prompt: 'Name' }), { timeoutMs: 20 })
    );
    try {
      await expect(answer).resolves.toBeUndefined();
      expect((await opened(host))[0]?.disposed).toBe(true);
    } finally {
      await host.stop();
    }
  });

  it('closes on the signal of the call as well', async () => {
    const closing = new AbortController();
    const { host, answer } = await asking(async (context) => [
      await context.ask.one(kinds, { signal: closing.signal }),
      await context.ask
        .wizard()
        .step('name', inputStep({}))
        .run({ title: 'New', signal: closing.signal }),
      context.signal.aborted,
    ]);
    try {
      await opened(host);
      closing.abort();
      await expect(answer).resolves.toMatchObject([undefined, { cancelled: true }, false]);
    } finally {
      await host.stop();
    }
  });

  it('still closes with the application where the call has a signal', async () => {
    const { host, answer } = await asking((context) =>
      context.ask.one(kinds, { signal: new AbortController().signal })
    );
    await opened(host);

    await host.stop();

    await expect(answer).resolves.toBeUndefined();
  });

  it('does not open once the operation is cancelled', async () => {
    const { host, answer } = await asking(async (context) => {
      await context.ask.one(kinds);
      return context.ask.text({ prompt: 'And then?' });
    });
    await opened(host);

    await host.stop();

    await expect(answer).resolves.toBeUndefined();
    expect(host.quickInput.inputBoxes).toHaveLength(0);
  });
});

describe('context.ask', () => {
  it('is one object for the whole operation', async () => {
    const { host, answer } = await asking((context) => context.ask === context.ask);
    try {
      await expect(answer).resolves.toBe(true);
    } finally {
      await host.stop();
    }
  });

  it('asks the service that a test put in the place of the real one', async () => {
    const asked: string[] = [];
    const scripted = {
      text: ({ prompt }: { readonly prompt: string }) => {
        asked.push(prompt);
        return Promise.resolve('scripted');
      },
    } as QuickInputService;
    const { host, answer } = await asking(
      (context) => context.ask.text({ prompt: 'Name' }),
      (services) => {
        services.replaceSingleton(QuickInput, () => scripted);
      }
    );
    try {
      await expect(answer).resolves.toBe('scripted');
      expect(asked).toEqual(['Name']);
    } finally {
      await host.stop();
    }
  });
});
