import {
  Workspace,
  defineCommandContract,
  defineModule,
  plainText,
  s,
} from '@kkdev92/vscode-ext-kit';

// From the Explorer's menu it gets the file that was clicked, from the palette
// nothing. Then it is about the file the user is in.
export const Reveal = defineCommandContract(
  { id: 'sample.reveal' },
  { args: s.tuple([s.fallback(s.uri(), undefined)]) }
);

export const foldersModule = defineModule('folders', (module) => {
  module.commands.handle(Reveal, {
    inject: { workspace: Workspace },
    execute: (context, [clicked], { workspace }) => {
      const target = clicked ?? context.editors.active?.document.uri;
      if (target === undefined) {
        context.notify.warn(context.l10n.t('Open a file first.'), { wait: false });
        return;
      }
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
});
