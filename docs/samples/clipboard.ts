import { Clipboard, defineCommandContract, defineModule, s } from '@kkdev92/vscode-ext-kit';

export const CopyPath = defineCommandContract(
  { id: 'sample.copyPath' },
  { args: s.tuple([s.fallback(s.uri(), undefined)]) }
);
export const UpperCaseClipboard = defineCommandContract<readonly [], void>({
  id: 'sample.upperCaseClipboard',
});

export const clipboardModule = defineModule('clipboard', (module) => {
  module.commands.handle(CopyPath, {
    inject: { clipboard: Clipboard },
    execute: async (context, [clicked], { clipboard }) => {
      const target = clicked ?? context.editors.active?.document.uri;
      if (target === undefined) {
        context.notify.warn(context.l10n.t('Open a file first.'), { wait: false });
        return;
      }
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
});
