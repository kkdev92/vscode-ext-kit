import {
  Localization,
  Log,
  defineCommandContract,
  defineExtension,
  defineModule,
  serviceToken,
} from '../../../dist/index.js';

const Formatter = serviceToken('sample.formatter');
const Format = defineCommandContract({ id: 'sample.format' });
const formatting = defineModule('formatting', { uses: { log: Log } }, (module) => {
  module.services.singleton(Formatter, {
    inject: { locale: Localization },
    create() {
      throw new Error('create was called');
    },
  });
  module.commands.handleTextEditor(Format, {
    inject: { formatter: Formatter },
    execute: () => undefined,
  });
});

export const app = defineExtension({ name: 'sample', modules: [formatting] });
