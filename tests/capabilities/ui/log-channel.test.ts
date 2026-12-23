/**
 * The LogChannel service, over the fake capability and through the test host.
 *
 * That the channel it opens is the one the application writes to is the
 * composition root's doing, and pinned in
 * `tests/vscode/foundation/extension.test.ts`. What VS Code does with the call
 * is checked in the Extension Host lane.
 */
import { describe, expect, it } from 'vitest';

import { LogChannel } from '../../../src/capabilities/ui/log-channel.js';
import { describePlan } from '../../../src/foundation/application/describe.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ViewShowOptions } from '../../../src/foundation/platform/ports.js';
import { createFakeLogChannel } from '../../../src/testing/fakes/fake-log-channel.js';
import { createTestHost } from '../../../src/testing/test-host.js';

describe('createFakeLogChannel', () => {
  it('records every time it was opened, in order, with what was asked', () => {
    const channel = createFakeLogChannel();

    expect(channel.shown).toEqual([]);
    channel.show();
    channel.show({ preserveFocus: true });

    expect(channel.shown).toEqual([{}, { preserveFocus: true }]);
  });
});

describe('the LogChannel service in an application', () => {
  const ShowLog = defineCommandContract<readonly [options?: ViewShowOptions], void>({
    id: 'sample.showLog',
  });
  const sample = defineModule('sample', (module) => {
    module.commands.handle(ShowLog, {
      inject: { channel: LogChannel },
      execute: (context, [options], { channel }) => {
        context.logger.info('about to be read');
        channel.show(options);
      },
    });
  });
  const plan = compileApplication({ name: 'sample', modules: [sample] });

  it('is injectable without being declared, and listed among the framework services', () => {
    // Compiling the plan above is the first half: injecting a token that
    // nothing registers fails preflight as a missing dependency.
    expect(LogChannel.id).toBe('framework.logChannel');
    expect(describePlan(plan).frameworkServices).toContain('framework.logChannel');
  });

  it('shows a test that the log was opened, and how, beside what was written', async () => {
    const host = createTestHost({ plan });
    await host.start();
    try {
      expect(host.logChannel.shown).toEqual([]);

      await host.application.commands.execute(ShowLog);
      await host.application.commands.execute(ShowLog, { preserveFocus: true });

      expect(host.logChannel.shown).toEqual([{}, { preserveFocus: true }]);
      expect(host.logs.at('info').map((entry) => entry.message)).toEqual([
        'about to be read',
        'about to be read',
      ]);
    } finally {
      await host.stop();
    }
  });
});
