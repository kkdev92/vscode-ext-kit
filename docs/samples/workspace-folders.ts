import {
  Workspace,
  defineCommandContract,
  defineModule,
  plainText,
  type WatchedUri,
} from '@kkdev92/vscode-ext-kit';

export const Reveal = defineCommandContract<readonly [WatchedUri], void>({ id: 'sample.reveal' });

export const foldersModule = defineModule('folders', (module): undefined => {
  module.commands.handle(Reveal, {
    inject: { workspace: Workspace },
    execute: (context, [target], { workspace }) => {
      // In no folder: say so, rather than show a path the user cannot place.
      if (workspace.folderOf(target) === undefined) {
        // A path can hold what VS Code draws as a link in a message.
        context.notify.warn(
          plainText(context.l10n.t('{0} is outside the workspace.', target.fsPath)),
          { wait: false }
        );
        return;
      }
      // The text the Explorer shows: relative to the folder, and starting with
      // the folder's name when more than one is open.
      context.notify.info(
        plainText(context.l10n.t('Revealed {0}', workspace.relativePath(target))),
        { wait: false }
      );
    },
  });

  // Folders come and go while the extension runs. The hosted service owns the
  // subscription, and gives it up when it stops.
  module.hostedServices.add({
    id: 'sample.folders',
    inject: { workspace: Workspace },
    start: (context, { workspace }) => {
      context.resources.own(
        workspace.onDidChangeFolders(() => {
          context.logger.info('folders changed', { count: workspace.folders().length });
        })
      );
    },
  });

  return undefined;
});
