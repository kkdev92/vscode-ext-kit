import {
  Clipboard,
  defineCommandContract,
  defineModule,
  type WatchedUri,
} from '@kkdev92/vscode-ext-kit';

export const CopyPath = defineCommandContract<readonly [WatchedUri], void>({
  id: 'sample.copyPath',
});
export const UpperCaseClipboard = defineCommandContract<readonly [], void>({
  id: 'sample.upperCaseClipboard',
});

export const clipboardModule = defineModule('clipboard', (module): undefined => {
  module.commands.handle(CopyPath, {
    inject: { clipboard: Clipboard },
    execute: async (context, [target], { clipboard }) => {
      await clipboard.writeText(target.fsPath);
      context.status.flash('$(clippy) Copied');
    },
  });

  module.commands.handle(UpperCaseClipboard, {
    inject: { clipboard: Clipboard },
    execute: async (context, _args, { clipboard }) => {
      const text = await clipboard.readText();
      // Empty is also what VS Code answers in a browser when the page may not
      // read the clipboard, so the message does not claim to know which.
      if (text.length === 0) {
        context.notify.warn(context.l10n.t('There is no text on the clipboard.'), { wait: false });
        return;
      }
      await clipboard.writeText(text.toUpperCase());
    },
  });

  return undefined;
});
