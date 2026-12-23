import { defineExtension } from '@kkdev92/vscode-ext-kit';
import { createTestHost } from '@kkdev92/vscode-ext-kit/testing';

import { Sync, uiModule } from './ui.js';

export async function syncsWhatWasChosen(): Promise<void> {
  // One module on its own. The plan of the whole extension does as well.
  const { plan } = defineExtension({ name: 'Sample', modules: [uiModule] });
  const host = createTestHost({ plan });
  await host.start();

  // What the user is going to do goes in first: here, the label they pick.
  host.quickInput._respondWith('Changed only');
  const synced = await host.application.commands.execute(Sync);

  // The second time, they press Escape.
  host.quickInput._respondWith(undefined);
  const syncedAgain = await host.application.commands.execute(Sync);

  await host.stop();

  // The fakes have kept what was shown.
  const asked = host.quickInput.quickPicks.map((pick) => pick.title);
  const told = host.notifications.shown.map((notification) => notification.message);
  if (!synced || syncedAgain || asked.length !== 2 || told.join() !== 'Sync finished') {
    throw new Error('the command did not do what was asked');
  }
}
