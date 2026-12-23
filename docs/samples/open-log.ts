import {
  LogChannel,
  defineCommandContract,
  defineModule,
  isCancellation,
} from '@kkdev92/vscode-ext-kit';

import { ProjectIndex } from './commands-and-services.js';

export const ShowLog = defineCommandContract<readonly [], void>({ id: 'sample.showLog' });
export const Reindex = defineCommandContract<readonly [], void>({ id: 'sample.reindex' });

export const logModule = defineModule('log', { uses: { channel: LogChannel } }, (module) => {
  // Something to ask of whoever reports a problem: run this, and copy what it shows.
  module.commands.handle(ShowLog, (_context, _args, { channel }) => {
    channel.show();
  });

  module.commands.handle(Reindex, {
    inject: { index: ProjectIndex },
    execute: async (context, _args, { channel, index }) => {
      try {
        await index.rebuild(context.signal);
      } catch (error) {
        if (isCancellation(error)) {
          throw error;
        }
        // What went wrong is in the log. The message says that it did, and
        // offers to go there.
        context.logger.error('the index was not rebuilt', error);
        const answer = await context.notify.error(context.l10n.t('The index was not rebuilt.'), {
          actions: [{ title: context.l10n.t('Show Log'), value: 'log' as const }],
        });
        if (answer === 'log') {
          channel.show();
        }
      }
    },
  });
});
