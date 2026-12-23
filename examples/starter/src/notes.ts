import {
  defineCommandContract,
  defineModule,
  defineSettings,
  defineStorage,
  s,
  setting,
  SimpleTreeDataProvider,
  toPickItem,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';

// Some of what follows is in package.json too, because VS Code reads that file
// before it runs any of this. tests/manifest.test.ts fails when the two differ.

const SavedNotes = defineStorage({
  key: 'notes.saved',
  scope: 'workspace',
  defaultValue: [] as readonly string[],
  schema: s.array(s.string()),
});

const Settings = defineSettings({
  section: 'notes',
  values: { confirmRemove: setting.boolean({ default: true }) },
});

export const AddNote = defineCommandContract<readonly [], void>({ id: 'notes.add' });

// The button on a row passes the row it is on. The Command Palette passes nothing.
export const RemoveNote = defineCommandContract(
  { id: 'notes.remove' },
  { args: s.tuple([s.optional(s.object({ id: s.string() }))]) }
);

/** A row of the view. Its id is the note itself, so the same note is kept once. */
function toRow(note: string): TreeItemData {
  return { id: note, label: note, icon: 'note' };
}

export const notesModule = defineModule('notes', (module) => {
  module.storage.add(SavedNotes);
  module.settings.add(Settings);

  module.treeViews.add({
    id: 'notes.list',
    inject: { saved: SavedNotes.token },
    resolveProvider: ({ saved }) => {
      const rows = new SimpleTreeDataProvider(saved.get().map(toRow));
      saved.onDidChange((notes) => {
        rows.setItems(notes.map(toRow));
      });
      return rows;
    },
  });

  module.commands.handle(AddNote, {
    inject: { saved: SavedNotes.token },
    execute: async (context, _args, { saved }) => {
      const note = await context.ask.text({
        title: 'Add Note',
        prompt: 'What is there to remember?',
        validate: (text) => (text.trim() === '' ? 'A note needs some text.' : undefined),
      });
      if (note !== undefined) {
        await saved.update((notes) => [...notes.filter((other) => other !== note), note]);
      }
    },
  });

  module.commands.handle(RemoveNote, {
    inject: { saved: SavedNotes.token, settings: Settings.token },
    execute: async (context, [row], { saved, settings }) => {
      const choices = saved.get().map((text) => toPickItem(text, { label: text }));
      const note = row?.id ?? (await context.ask.one(choices, { title: 'Remove Note' }))?.value;
      if (note === undefined) {
        return;
      }
      if (settings.read().values.confirmRemove) {
        const sure = await context.notify.confirm(`Remove "${note}"?`, {
          yesText: 'Remove',
          noText: 'Cancel',
        });
        if (!sure) {
          return;
        }
      }
      await saved.update((notes) => notes.filter((other) => other !== note));
    },
  });
});
