/**
 * The Clipboard service, over the fake capability and through the test host.
 *
 * The real adapter forwards to `vscode.env.clipboard`; that forwarding is
 * pinned over a stand-in in `tests/vscode/capabilities/clipboard.test.ts`.
 * These pin the fake's rules, the service passing a failure on, and the
 * wiring.
 */
import { describe, expect, it } from 'vitest';

import {
  Clipboard,
  createClipboardService,
  type ClipboardService,
} from '../../../src/capabilities/clipboard/clipboard.js';
import { describePlan } from '../../../src/foundation/application/describe.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import { createFakeClipboard } from '../../../src/testing/fakes/fake-clipboard.js';
import { createTestHost } from '../../../src/testing/test-host.js';

describe('createFakeClipboard', () => {
  it('starts empty, or with what it was given', async () => {
    await expect(createFakeClipboard().readText()).resolves.toBe('');
    await expect(createFakeClipboard('copied elsewhere').readText()).resolves.toBe(
      'copied elsewhere'
    );
  });

  it('holds the last text written and records every write in order', async () => {
    const clipboard = createFakeClipboard('before');

    await clipboard.writeText('first');
    await clipboard.writeText('second');

    await expect(clipboard.readText()).resolves.toBe('second');
    expect(clipboard.writes).toEqual(['first', 'second']);
  });

  it('takes text from elsewhere without counting it as a write', async () => {
    const clipboard = createFakeClipboard();

    clipboard._set('copied in another application');

    await expect(clipboard.readText()).resolves.toBe('copied in another application');
    expect(clipboard.writes).toEqual([]);
  });

  it('fails one read or write for each failure queued, then works again', async () => {
    const clipboard = createFakeClipboard('held');
    const busy = new Error('clipboard is busy');
    clipboard._failNext(busy);
    clipboard._failNext(busy);

    await expect(clipboard.readText()).rejects.toBe(busy);
    await expect(clipboard.writeText('lost')).rejects.toBe(busy);
    // A failed write changed nothing.
    await expect(clipboard.readText()).resolves.toBe('held');
    expect(clipboard.writes).toEqual([]);

    await clipboard.writeText('kept');
    expect(clipboard.writes).toEqual(['kept']);
  });
});

describe('createClipboardService', () => {
  it('reads and writes the capability it was built over', async () => {
    const capability = createFakeClipboard('from elsewhere');
    const clipboard = createClipboardService(capability);

    await expect(clipboard.readText()).resolves.toBe('from elsewhere');
    await clipboard.writeText('from here');

    expect(capability.writes).toEqual(['from here']);
  });

  it('passes a failure on, rather than answering empty or swallowing a lost write', async () => {
    const capability = createFakeClipboard('held');
    const clipboard = createClipboardService(capability);
    const busy = new Error('clipboard is busy');

    capability._failNext(busy);
    await expect(clipboard.readText()).rejects.toBe(busy);
    capability._failNext(busy);
    await expect(clipboard.writeText('lost')).rejects.toBe(busy);
  });

  it('has the shape of the fake, so a feature that takes it is tested with the fake alone', async () => {
    const upperCase = async (clipboard: ClipboardService): Promise<void> => {
      await clipboard.writeText((await clipboard.readText()).toUpperCase());
    };
    const clipboard = createFakeClipboard('shout');

    await upperCase(clipboard);

    expect(clipboard.writes).toEqual(['SHOUT']);
  });
});

describe('the Clipboard service in an application', () => {
  const Paste = defineCommandContract<readonly [], string>({ id: 'sample.paste' });
  const Copy = defineCommandContract<readonly [string], undefined>({ id: 'sample.copy' });
  const sample = defineModule('sample', (builder): undefined => {
    builder.commands.handle(Paste, {
      inject: { clipboard: Clipboard },
      execute: (_context, _args, { clipboard }) => clipboard.readText(),
    });
    builder.commands.handle(Copy, {
      inject: { clipboard: Clipboard },
      execute: async (_context, [text], { clipboard }): Promise<undefined> => {
        await clipboard.writeText(text);
        return undefined;
      },
    });
    return undefined;
  });
  const plan = compileApplication({ name: 'sample', modules: [sample] });

  it('is injectable without being declared, and listed among the framework services', () => {
    // Compiling the plan above is the first half: injecting a token that
    // nothing registers fails preflight as a missing dependency.
    expect(Clipboard.id).toBe('framework.clipboard');
    expect(describePlan(plan).frameworkServices).toContain('framework.clipboard');
  });

  it("reads what a test put on the host's clipboard, and shows what a handler wrote", async () => {
    const host = createTestHost({ plan });
    await host.start();

    host.clipboard._set('copied elsewhere');
    await expect(host.application.commands.execute(Paste)).resolves.toBe('copied elsewhere');

    await host.application.commands.execute(Copy, 'copied here');
    expect(host.clipboard.writes).toEqual(['copied here']);

    await host.stop();
  });

  it('rejects the command with what the clipboard failed with', async () => {
    const host = createTestHost({ plan });
    await host.start();

    host.clipboard._failNext(new Error('clipboard is busy'));
    await expect(host.application.commands.execute(Paste)).rejects.toThrow('clipboard is busy');
    // One failure was queued; the next read works.
    await expect(host.application.commands.execute(Paste)).resolves.toBe('');

    await host.stop();
  });
});
