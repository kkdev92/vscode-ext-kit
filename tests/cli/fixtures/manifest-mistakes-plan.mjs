// An extension that needs more of its manifest than an entry for each thing: a
// command that cannot run without its argument, a view that is a webview, and a
// panel that is restored.
import { defineCommandContract, defineExtension, defineModule, s } from '../../../dist/index.js';

const OpenItem = defineCommandContract(
  { id: 'sample.openItem' },
  { args: s.tuple([s.object({ id: s.string() })]) }
);

const items = defineModule('items', (module) => {
  module.commands.handle(OpenItem, () => undefined);
  module.webviews.addView({ id: 'sample.page', resolve: () => undefined });
  module.webviews.restorePanel({ viewType: 'sample.report', restore: () => undefined });
  return undefined;
});

export const app = defineExtension({ name: 'sample', modules: [items] });
