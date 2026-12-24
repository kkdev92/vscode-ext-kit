import { defineCommandContract, defineModule, s, type WatchedUri } from '@kkdev92/vscode-ext-kit';

// For the code of the extension to call, with both. Anyone can run a command,
// though, so the schema turns away a call that comes without them.
export const RevealWord = defineCommandContract<readonly [WatchedUri, string], boolean>(
  { id: 'sample.revealWord' },
  { args: s.tuple([s.uri(), s.string({ minLength: 1 })]) }
);
export const UnsavedReport = defineCommandContract<readonly [], void>({
  id: 'sample.unsavedReport',
});

export const documentsModule = defineModule('documents', (module) => {
  // Jump to a word in a file. `openDocument` loads the file without showing
  // it, and resolves to the document already open when there is one, so the
  // search sees what the user has typed and not yet saved.
  module.commands.handle(RevealWord, async (context, [uri, word]) => {
    const document = await context.editors.openDocument(uri);
    const offset = document.text().indexOf(word);
    if (offset === -1) {
      return false;
    }
    await context.editors.show(document, {
      selection: document.rangeOfOffsets(offset, offset + word.length),
    });
    return true;
  });

  // A report in a tab of its own, beside what the user is working on.
  module.commands.handle(UnsavedReport, async (context) => {
    const unsaved = context.editors
      .documents()
      // Loaded is wider than "a file with a tab": a channel showing in the
      // Output panel is a document too, so say which ones are meant.
      .filter((document) => document.uri.scheme === 'file' && document.isDirty)
      .map((document) => `- ${document.uri.fsPath} (${String(document.lineCount)} lines)`);

    await context.editors.show(
      { content: ['# Unsaved files', '', ...unsaved].join('\n'), languageId: 'markdown' },
      { column: 'beside', preview: false }
    );
  });
});
