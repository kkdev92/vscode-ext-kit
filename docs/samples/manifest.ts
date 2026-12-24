import {
  defineCommandContract,
  defineExtension,
  defineModule,
  defineSettings,
  setting,
  type TreeItemLike,
} from '@kkdev92/vscode-ext-kit';
import { assertManifestMatches, declaredContributions } from '@kkdev92/vscode-ext-kit/testing';

// VS Code reads package.json before any extension code runs, so the manifest
// and `src` can never collapse into one file. What overlaps is small and
// mechanical -- ids, types, defaults, enum values, numeric bounds, scopes --
// and this is the check that keeps the two from drifting apart there.
const Settings = defineSettings({
  section: 'sample',
  values: {
    limit: setting.number({ default: 10, minimum: 1 }),
    mode: setting.enum({ values: ['fast', 'thorough'], default: 'fast' }),
  },
});

const Refresh = defineCommandContract<readonly [], void>({ id: 'sample.refresh' });

const projects = defineModule('projects', (module) => {
  module.settings.add(Settings);
  module.commands.handle(Refresh, () => undefined);
  module.treeViews.add({
    id: 'sample.projects',
    // A provider of your own goes here; this one shows an empty view.
    resolveProvider: () => ({ getTreeItem: (row: TreeItemLike) => row, getChildren: () => [] }),
  });
});

// The export of the extension's entry module, which a test can import: nothing
// here touches VS Code until `activate` runs.
export const app = defineExtension({ name: 'sample', modules: [projects] });

// Call this from whichever test runner you use, with the parsed package.json
// (`JSON.parse(readFileSync('package.json', 'utf8'))`). It has no runner
// dependency of its own, and it throws once -- naming every disagreement and
// printing the JSON to paste, so the fix is always "update the manifest".
export function checkManifest(manifest: unknown): void {
  assertManifestMatches(manifest, {
    // Every command, settings group, view and restored panel the modules
    // declare, read off the plan. Listing them again here would be a second copy
    // to keep in step by hand, and the copy that falls behind is the one this
    // check trusts.
    ...declaredContributions(app.plan),
    // Opting in checks that every contributed keybinding binds a command the
    // plan declares. VS Code accepts one naming a command nothing registers
    // and then does nothing when the key is pressed; `allow` is for the
    // built-ins an extension deliberately puts a key on.
    keybindings: { allow: ['workbench.action.files.save'] },
    // Opting in checks that `engines.vscode` admits no VS Code older than this
    // package runs on. Nothing else compares the two, so without it a range
    // left behind after the package raises its floor goes unnoticed.
    engines: true,
  });
}
