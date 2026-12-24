import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createVSCodeMock } from '../src/testing/mock/vscode-mock.js';

/**
 * The guide's lookup from a `vscode` call to the entry that replaces it,
 * checked on both sides.
 *
 * The table is prose, so nothing compiles it, and it is the one place a reader
 * arrives knowing only the VS Code name. A row that names an entry this package
 * no longer has sends them to something that does not exist; a VS Code name
 * with a typo is a row nobody finds. Each name on the right is therefore
 * resolved on the real thing — the module builder, a handler's context, the
 * service behind a token — and each name on the left is looked up in the VS
 * Code typings this package is built against.
 *
 * It also runs the other way for the framework's services: one that is
 * injectable without being declared has to have a row, which is what makes a
 * service added later ask for its line here.
 *
 * What counts as an entry in the right-hand column: a dotted name, a name that
 * starts with a capital, and a `define…` function. Other words in backticks are
 * prose — an option, a property — and are left alone.
 */
vi.mock('vscode', () => createVSCodeMock(vi));

const kit = await import('../src/index.js');
const { createTestHost } = await import('../src/testing/index.js');
const { compileApplication, FRAMEWORK_SERVICES } =
  await import('../src/foundation/application/plan.js');

const HEADING = '\n## Coming from the VS Code API\n';
const guide = readFileSync(join('docs', 'guide.md'), 'utf8').split('\r\n').join('\n');
const start = guide.indexOf(HEADING);
const end = guide.indexOf('\n## ', start + HEADING.length);
const section = start === -1 ? '' : guide.slice(start, end === -1 ? undefined : end);

const rows = section
  .split('\n')
  .filter(
    (line) => line.startsWith('| ') && !line.startsWith('| ---') && !line.startsWith('| With ')
  )
  .map((line) => {
    const [vscode = '', here = ''] = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    return { vscode, here };
  });

const names = (text: string): string[] =>
  [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');

/**
 * What a VS Code after the oldest supported one added. The typings follow the
 * oldest, so they do not have these yet, and the adapter asks for them with care.
 * One that the typings have caught up with fails the test until it is taken out.
 */
const NEWER_THAN_THE_TYPINGS = ['workspace.isAgentManaged'];

const exported = new Map<string, unknown>(Object.entries(kit));

const MISSING = Symbol('missing');

function member(target: unknown, key: string): unknown {
  if ((typeof target !== 'object' && typeof target !== 'function') || target === null) {
    return MISSING;
  }
  return key in target ? (target as Record<string, unknown>)[key] : MISSING;
}

function reaches(target: unknown, path: readonly string[]): boolean {
  let current = target;
  for (const key of path) {
    current = member(current, key);
    if (current === MISSING) {
      return false;
    }
  }
  return true;
}

/** The export name of each framework service, as a module would write it. */
const frameworkTokens = new Map<string, (typeof FRAMEWORK_SERVICES)[number]>(
  FRAMEWORK_SERVICES.map((token) => [
    [...exported].find(([, value]) => value === token)?.[0] ?? token.id,
    token,
  ])
);

/**
 * Resolves the right-hand names against a running application.
 *
 * One module declares what the names are rooted in and a command reports, from
 * inside its handler, which of them are there: the builder while the module is
 * being defined, the context and the injected services while an operation is
 * live, and an editor while one is open.
 */
async function unresolved(entries: readonly string[]): Promise<string[]> {
  const found = new Map<string, boolean>();
  const Run = kit.defineCommandContract<readonly [], void>({ id: 'lookup.run' });
  const Settings = kit.defineSettings({
    section: 'lookup',
    values: { enabled: kit.setting.boolean({ default: true }) },
  });

  const View = kit.defineTreeView({ id: 'lookup.view' });
  const Page = kit.defineWebviewView({ id: 'lookup.page' });
  const Status = kit.defineStatusBarItem({ id: 'lookup.status', text: 'Lookup' });
  const Language = kit.defineLanguageStatusItem({
    id: 'lookup.language',
    selector: 'plaintext',
    name: 'Lookup',
    text: 'Lookup',
  });

  const lookup = kit.defineModule('lookup', (module): undefined => {
    for (const entry of entries) {
      const [root, ...path] = entry.split('.');
      if (root === 'module') {
        found.set(entry, reaches(module, path));
      }
    }
    module.settings.add(Settings);
    module.treeViews.add(View, { provider: () => new kit.SimpleTreeDataProvider() });
    module.webviews.addView(Page, { resolve: () => undefined });
    module.statusBar.add(Status);
    module.languageStatus.add(Language);
    module.commands.handle(Run, {
      inject: {
        ...Object.fromEntries(frameworkTokens),
        SettingsAccessor: Settings.token,
        ManagedTreeView: View.token,
        ManagedWebviewView: Page.token,
        ManagedStatusBarItem: Status.token,
        ManagedLanguageStatusItem: Language.token,
      },
      execute: (context, _args, services) => {
        // What a listener for the settings group is handed when it changes.
        let settingsChange: unknown;
        const subscription = services.SettingsAccessor.onDidChange((event) => {
          settingsChange = event;
        });
        host.settings._fireChange(['lookup.enabled']);
        subscription.dispose();

        const panel = context.services.get(kit.Webviews).openPanel({
          viewType: 'lookup.panel',
          title: 'Lookup',
        });

        const roots = new Map<string, unknown>([
          ...Object.entries(services),
          ['context', context],
          ['SettingsChangeEvent', settingsChange],
          // What `Webviews.openPanel` returns.
          ['ManagedWebviewPanel', panel],
          // The type `Editors.active` returns, which is how the page names an
          // editor's own members.
          ['ActiveEditor', member(member(services, 'Editors'), 'active')],
          // And the type that editor's `document` is, for a document's.
          ['OpenDocument', member(member(member(services, 'Editors'), 'active'), 'document')],
        ]);
        for (const entry of entries) {
          const [root = '', ...path] = entry.split('.');
          if (root === 'module') {
            continue;
          }
          found.set(
            entry,
            roots.has(root)
              ? reaches(roots.get(root), path)
              : path.length === 0 && exported.has(root)
          );
        }
      },
    });
    return undefined;
  });

  const host = createTestHost({
    plan: compileApplication({ name: 'lookup', modules: [lookup] }),
  });
  await host.start();
  host.editors._open({ text: 'text' });
  await host.application.commands.execute(Run);
  await host.stop();

  return entries.filter((entry) => found.get(entry) !== true);
}

const isEntry = (name: string): boolean =>
  name.includes('.') || /^[A-Z]/.test(name) || name.startsWith('define');

describe('the lookup from a vscode call', () => {
  it('is found, and is not empty', () => {
    // Without this a renamed heading would switch every case below off.
    expect(rows.length).toBeGreaterThanOrEqual(30);
  });

  it('names only entries this package has', async () => {
    const entries = [
      ...new Set([
        ...rows.flatMap((row) => names(row.here)).filter(isEntry),
        // The paragraph under the tables names the services a context carries.
        ...names(section).filter((name) => /^context\.[a-z]+$/i.test(name)),
      ]),
    ];

    expect(entries.length).toBeGreaterThanOrEqual(40);
    expect(await unresolved(entries)).toEqual([]);
  });

  it('gives every framework service a row', () => {
    const named = new Set(
      rows.flatMap((row) => names(row.here)).map((name) => name.split('.')[0] ?? '')
    );

    expect([...frameworkTokens.keys()].filter((name) => !named.has(name))).toEqual([]);
  });

  it('spells the VS Code names as the typings do', () => {
    const typings = readFileSync(join('node_modules', '@types', 'vscode', 'index.d.ts'), 'utf8')
      .split('\r\n')
      .join('\n');
    // A top-level declaration of the `vscode` module, from its opening line to
    // the brace that closes it at the same depth. An interface can take a type
    // parameter and extend another.
    const block = (opening: string): string | undefined => {
      const from = typings.search(
        new RegExp(`\\n\\texport ${opening}(?:<\\w+>)?(?: extends [^{\\n]+)? {\\n`)
      );
      return from === -1 ? undefined : typings.slice(from, typings.indexOf('\n\t}\n', from));
    };
    const declares = (root: string, name: string): boolean => {
      const namespace = block(`namespace ${root}`);
      if (namespace !== undefined) {
        return new RegExp(`\\bexport (?:function|const|let|var) ${name}\\b`).test(namespace);
      }
      return new RegExp(`\\n\\t\\t(?:readonly )?${name}\\b`).test(block(`interface ${root}`) ?? '');
    };

    const dotted = [...new Set(rows.flatMap((row) => names(row.vscode)))].filter((name) =>
      name.includes('.')
    );
    const misspelt = dotted.filter((name) => {
      const [root = '', leaf = ''] = name.split('.');
      return !declares(root, leaf);
    });

    expect(dotted.length).toBeGreaterThanOrEqual(30);
    expect(misspelt).toEqual(NEWER_THAN_THE_TYPINGS);
  });
});
