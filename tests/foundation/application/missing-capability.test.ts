/**
 * A framework service whose capability was not supplied.
 *
 * The application still starts: a host that has no status bar, say, is a
 * supported host. What fails is the first injection of the service, with a
 * message that names the service and the capability to supply.
 */
import { describe, expect, it } from 'vitest';

import { createApplication } from '../../../src/foundation/application/application.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ServiceToken } from '../../../src/foundation/services/token.js';
import { Clipboard } from '../../../src/capabilities/clipboard/clipboard.js';
import { Editors } from '../../../src/capabilities/editor/editor.js';
import { LogChannel } from '../../../src/capabilities/ui/log-channel.js';
import { Localization } from '../../../src/capabilities/l10n/localization.js';
import { Secrets } from '../../../src/capabilities/secrets/secrets.js';
import { Notifications } from '../../../src/capabilities/ui/notifications.js';
import { QuickInput } from '../../../src/capabilities/ui/quick-input-service.js';
import { StatusBar } from '../../../src/capabilities/ui/status-bar-service.js';
import { Webviews } from '../../../src/capabilities/views/webview/host.js';
import { FileWatchers } from '../../../src/capabilities/workspace/watch-service.js';
import { Workspace } from '../../../src/capabilities/workspace/workspace.js';
import { createFakeCommands } from '../../../src/testing/fakes/fake-commands.js';
import { createFakeEnvironment } from '../../../src/testing/fakes/fake-environment.js';

const cases: readonly (readonly [string, ServiceToken<unknown>, string])[] = [
  ['Notifications', Notifications, 'The Notifications service needs a notifications capability'],
  ['Webviews', Webviews, 'The Webviews service needs a webviews capability'],
  ['Secrets', Secrets, 'The Secrets store needs a secrets capability'],
  ['StatusBar', StatusBar, 'The StatusBar service needs a statusBar capability'],
  ['Editors', Editors, 'The Editors service needs an editors capability'],
  ['Localization', Localization, 'The Localization service needs a localization capability'],
  ['QuickInput', QuickInput, 'The QuickInput service needs a quickInput capability'],
  ['FileWatchers', FileWatchers, 'The FileWatchers service needs a fileWatchers capability'],
  ['Workspace', Workspace, 'The Workspace service needs a workspace capability'],
  ['Clipboard', Clipboard, 'The Clipboard service needs a clipboard capability'],
  ['LogChannel', LogChannel, 'The LogChannel service needs a logChannel capability'],
];

describe('a framework service without its capability', () => {
  it.each(cases)('fails the first injection of %s by name', async (_name, token, message) => {
    const Use = defineCommandContract<readonly [], undefined>({ id: 'sample.use' });
    const module = defineModule('sample', (builder): undefined => {
      builder.commands.handle(Use, {
        inject: { service: token },
        execute: (): undefined => undefined,
      });
      return undefined;
    });
    const application = createApplication({
      plan: compileApplication({ name: 'sample', modules: [module] }),
      capabilities: { commands: createFakeCommands(), environment: createFakeEnvironment({}) },
    });
    await application.activate({ subscriptions: [] });

    await expect(application.commands.execute(Use)).rejects.toThrow(
      `${message}, but none was supplied to createApplication.`
    );

    await application.deactivate();
  });
});
