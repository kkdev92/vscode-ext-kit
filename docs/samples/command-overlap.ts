import { defineCommandContract, defineModule, s } from '@kkdev92/vscode-ext-kit';

import { ProjectIndex } from './commands-and-services.js';

export const Refresh = defineCommandContract<readonly [], number>({ id: 'sample.refresh' });
export const ShowPage = defineCommandContract(
  { id: 'sample.showPage' },
  { args: s.tuple([s.string({ minLength: 1 })]) }
);

export const overlapModule = defineModule('overlap', (module) => {
  // One refresh is enough for both calls. The second starts nothing, and has
  // the number that the first one comes to.
  module.commands.handle(Refresh, {
    inject: { index: ProjectIndex },
    whileRunning: 'join',
    execute: (context, _args, { index }) => index.rebuild(context.signal),
  });

  // The user wants to see the page that was asked for last. Side by side, a slow
  // answer for the first could come after it and take its place.
  module.commands.handle(ShowPage, {
    whileRunning: 'restart',
    execute: async (context, [name]) => {
      const address = `https://docs.example.com/${encodeURIComponent(name)}`;
      const response = await fetch(address, { signal: context.signal });
      const content = await response.text();
      await context.editors.show({ content, languageId: 'html' }, { preview: true });
    },
  });
});
