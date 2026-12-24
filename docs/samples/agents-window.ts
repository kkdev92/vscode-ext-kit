import {
  Workspace,
  defineCommandContract,
  defineModule,
  defineStatusBarItem,
} from '@kkdev92/vscode-ext-kit';

const LastBuild = defineStatusBarItem({ id: 'sample.lastBuild', text: '$(tools) Not built' });

export const Build = defineCommandContract({ id: 'sample.build', title: 'Build' });

export const buildModule = defineModule('build', (module) => {
  module.statusBar.add(LastBuild);

  module.commands.handle(Build, {
    inject: { workspace: Workspace, lastBuild: LastBuild.token },
    execute: (context, _args, { workspace, lastBuild }) => {
      const result = context.l10n.t('Built in {0} seconds', 4);
      lastBuild.update(`$(tools) ${result}`);
      // The Agents window has no status bar to read it from.
      if (workspace.isAgentManaged()) {
        context.notify.info(result, { wait: false });
      }
    },
  });
});
