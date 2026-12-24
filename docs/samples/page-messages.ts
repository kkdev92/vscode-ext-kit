import {
  defineCommandContract,
  defineModule,
  defineWebviewProtocol,
  s,
  Webviews,
  type WebviewRpcSchema,
} from '@kkdev92/vscode-ext-kit';

import { ProjectIndex } from './commands-and-services.js';

/** What the page and the extension say to each other. */
export interface ProjectMessages extends WebviewRpcSchema {
  hostRequests: { rebuild: { params: { force: boolean }; result: number } };
  hostEvents: { counted: number };
}

/** The same, with a check on what the page sends. */
const ProjectProtocol = defineWebviewProtocol<ProjectMessages>({
  hostRequests: { rebuild: s.object({ force: s.boolean() }) },
});

export const OpenProjects = defineCommandContract<readonly [], void>({
  id: 'sample.openProjects',
});

export const projectPageModule = defineModule('projectPage', (module) => {
  module.commands.handle(OpenProjects, {
    inject: { webviews: Webviews, index: ProjectIndex },
    execute: async (_context, _args, { webviews, index }) => {
      const panel = webviews.openPanel({
        viewType: 'sample.projects',
        title: 'Projects',
        enableScripts: true,
        protocol: ProjectProtocol,
      });
      // This `context` is the request's. The command that opened the panel has
      // ended long before the user presses the button in it.
      panel.rpc.onRequest('rebuild', async ({ force }, context) => {
        const question = context.l10n.t('Read every project again?');
        if (force && !(await context.notify.confirm(question))) {
          return index.count();
        }
        return index.rebuild(context.signal);
      });
      await panel.setHtmlFromTemplate('media/projects.html', { cspSource: panel.cspSource });
      panel.rpc.emit('counted', index.count());
    },
  });
});
