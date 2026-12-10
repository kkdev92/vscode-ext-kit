import {
  defineExtension,
  defineModule,
  defineSettings,
  serviceToken,
  setting,
} from '../../../dist/index.js';

const History = serviceToken('quick.history');
const Other = serviceToken('quick-history');
const Config = defineSettings({
  section: 'quick',
  values: { size: setting.integer({ default: 5 }) },
});

const module = defineModule('quick', (m) => {
  m.settings.add(Config);
  m.services.singleton(History, { inject: { config: Config.token }, create: () => ({}) });
  m.services.singleton(Other, () => ({}));
  m.treeViews.add({
    id: 'quick.history',
    inject: { history: History, other: Other },
    resolveProvider: ({ history }) => history,
  });
  m.editorWatchers.add({
    id: 'quick.follow',
    events: ['save'],
    inject: { history: History },
    handle: () => undefined,
  });
  return undefined;
});

export const app = defineExtension({ name: 'quick', modules: [module] });
