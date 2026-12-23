import { defineCommandContract, defineModule, s } from '@kkdev92/vscode-ext-kit';

// The palette passes nothing. A keybinding passes what the user wrote as its
// `args` in keybindings.json, which can be anything. The contract takes its
// argument types from the schema, so there is nothing to write twice.
export const InsertText = defineCommandContract(
  { id: 'sample.insertText' },
  { args: s.tuple([s.optional(s.object({ text: s.string({ minLength: 1 }) }))]) }
);

export const insertModule = defineModule('insert', (module): undefined => {
  module.commands.handle(InsertText, async (context, [options]) => {
    // Checked before this runs: `options` is absent, or has a text in it.
    const text =
      options?.text ?? (await context.ask.text({ prompt: context.l10n.t('Text to insert') }));
    if (text !== undefined) {
      await context.editors.active?.insertAtCursor(text);
    }
  });

  return undefined;
});
