import {
  defineCommandContract,
  defineModule,
  type LocalizationService,
} from '@kkdev92/vscode-ext-kit';

// There is no `l10n` yet where a table like this one is written, so its texts are
// translated where they are shown. The function only marks them: it is what
// `vscode-ext-kit l10n --call translatable` looks for.
const translatable = (message: string): string => message;

const states = {
  draft: translatable('Draft'),
  published: translatable('Published'),
};

function describe(l10n: LocalizationService, name: string, state: keyof typeof states): string {
  // The text is written in the call, and what varies is a value beside it. With
  // `${name}` in the text, every name would ask for a translation of its own.
  return l10n.t('{0} is now: {1}', name, l10n.t(states[state]));
}

export const Publish = defineCommandContract<readonly [], void>({ id: 'sample.publish' });

export const publishingModule = defineModule('publishing', (module) => {
  module.commands.handle(Publish, (context) => {
    const { l10n, notify, status } = context;
    notify.info(describe(l10n, 'notes.md', 'published'), { wait: false });

    // A comment is for the translator, and it is part of the key. A word with two
    // meanings needs one, since its translations differ.
    status.flash(l10n.t({ message: 'Open', comment: 'The state of a file, not the verb' }));
  });
});
