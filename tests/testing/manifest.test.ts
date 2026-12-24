/**
 * Public manifest-assertion contract.
 *
 * These tests pin the mechanical overlap for which source is authoritative and
 * the “report all disagreements” ergonomics. Add cases here when
 * `DeclaredContributions` begins checking another machine-facing fact; do not
 * add assertions for human-facing manifest fields that source cannot own.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { s } from '../../src/capabilities/core/schema.js';
import { compileApplication } from '../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../src/foundation/commands/contract.js';
import { defineModule } from '../../src/foundation/modules/definition.js';
import { defineSettings, setting } from '../../src/foundation/settings/definition.js';
import {
  assertManifestMatches,
  declaredContributions,
  diffManifest,
} from '../../src/testing/manifest.js';

const Refresh = defineCommandContract({ id: 'sample.refresh' });
const Clear = defineCommandContract({ id: 'sample.clear' });

const Options = defineSettings({
  section: 'sample',
  values: {
    limit: setting.integer({ default: 10, minimum: 1 }),
    mode: setting.enum({ values: ['fast', 'safe'], default: 'safe' }),
  },
});

/** A manifest that agrees with everything above. */
function agreeingManifest(): unknown {
  return {
    contributes: {
      commands: [
        { command: 'sample.refresh', title: 'Refresh' },
        { command: 'sample.clear', title: 'Clear' },
      ],
      configuration: {
        properties: {
          'sample.limit': {
            type: 'integer',
            default: 10,
            minimum: 1,
            scope: 'window',
            description: 'Limit',
          },
          'sample.mode': {
            type: 'string',
            default: 'safe',
            enum: ['fast', 'safe'],
            scope: 'window',
            description: 'Mode',
          },
        },
      },
      views: { sampleContainer: [{ id: 'sample.tree', name: 'Tree' }] },
    },
  };
}

/**
 * Keeping package.json and `src` in step, without generating either.
 *
 * VS Code reads the manifest before the extension's code runs, so the two can
 * never become one file. What overlaps is small — ids, types, defaults, enum
 * values and scopes—and this is what stops it drifting. Presentation and other
 * contribution points remain the manifest's responsibility.
 */
describe('assertManifestMatches', () => {
  const declared = {
    settings: [Options],
    commands: [Refresh, Clear],
    views: ['sample.tree'],
  };

  it('passes when the manifest agrees', () => {
    expect(() => {
      assertManifestMatches(agreeingManifest(), declared);
    }).not.toThrow();
  });

  it('does not ask the manifest for a section the extension only reads', () => {
    // `editor.tabSize` is VS Code's. Declaring it gives the extension the same
    // typed accessor; `contributed: false` says the manifest must not carry it.
    const Editor = defineSettings({
      section: 'editor',
      values: { tabSize: setting.integer({ default: 4 }) },
      contributed: false,
    });

    expect(() => {
      assertManifestMatches(agreeingManifest(), { ...declared, settings: [Options, Editor] });
    }).not.toThrow();
    expect(diffManifest(agreeingManifest(), { settings: [Editor] })).toEqual([]);
  });

  it('names a command src declares and the manifest is missing, with the JSON to paste', () => {
    const manifest = agreeingManifest() as { contributes: { commands: unknown[] } };
    manifest.contributes.commands = [{ command: 'sample.refresh', title: 'Refresh' }];

    expect(() => {
      assertManifestMatches(manifest, declared);
    }).toThrow(/"sample\.clear" is declared in src but missing[\s\S]*"command": "sample\.clear"/u);
  });

  it('names a command the manifest offers that nothing handles', () => {
    const manifest = agreeingManifest() as { contributes: { commands: unknown[] } };
    manifest.contributes.commands.push({ command: 'sample.ghost', title: 'Ghost' });

    expect(() => {
      assertManifestMatches(manifest, declared);
    }).toThrow(/"sample\.ghost" is in contributes\.commands but no contract declares it/u);
  });

  it('catches a type that drifted, which is what `integer` exists to make visible', () => {
    const manifest = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    const limit = manifest.contributes.configuration.properties['sample.limit'];
    if (limit !== undefined) {
      limit['type'] = 'number';
    }

    expect(() => {
      assertManifestMatches(manifest, declared);
    }).toThrow(/"sample\.limit" is "number" in the manifest and "integer" in src/u);
  });

  it('catches a default and an enum that drifted', () => {
    const manifest = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    const limit = manifest.contributes.configuration.properties['sample.limit'];
    const mode = manifest.contributes.configuration.properties['sample.mode'];
    if (limit !== undefined) {
      limit['default'] = 25;
    }
    if (mode !== undefined) {
      mode['enum'] = ['fast'];
    }

    let message = '';
    try {
      assertManifestMatches(manifest, declared);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    // Everything at once: fixing a manifest one failing assertion at a time is
    // the slowest possible way to do it.
    expect(message).toMatch(/defaults to 25 in the manifest and 10 in src/u);
    expect(message).toMatch(/allows \["fast"\] in the manifest/u);
    expect(message).toMatch(/in 2 place\(s\)/u);
  });

  it('catches a bound the manifest does not state, which lets the editor accept what src rejects', () => {
    const manifest = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    delete manifest.contributes.configuration.properties['sample.limit']?.['minimum'];

    expect(() => {
      assertManifestMatches(manifest, declared);
    }).toThrow(/"sample\.limit" has no minimum in the manifest and a minimum of 1 in src/u);
  });

  it('catches a bound that drifted beside ones that agree, a nullable setting included', () => {
    const Bounded = defineSettings({
      section: 'sample',
      values: {
        ratio: setting.number({ default: 0.5, minimum: 0, maximum: 1 }),
        // Clearable, and still bounded: the bound is about the number.
        width: setting.nullable(setting.integer({ default: 80, maximum: 400 })),
      },
    });
    const manifest = {
      contributes: {
        configuration: {
          properties: {
            'sample.ratio': { type: 'number', default: 0.5, minimum: 0, maximum: 2 },
            'sample.width': { type: ['integer', 'null'], default: 80, maximum: 400 },
          },
        },
      },
    };

    expect(diffManifest(manifest, { settings: [Bounded] }).map((m) => m.summary)).toEqual([
      'setting "sample.ratio" has a maximum of 2 in the manifest and a maximum of 1 in src',
    ]);
  });

  it('leaves a bound alone that only the manifest states', () => {
    const Unbounded = defineSettings({
      section: 'sample',
      values: { limit: setting.integer({ default: 10 }) },
    });
    const manifest = {
      contributes: {
        configuration: {
          properties: { 'sample.limit': { type: 'integer', default: 10, minimum: 1, maximum: 50 } },
        },
      },
    };

    // The editor offers less than the extension accepts, which breaks nothing.
    expect(diffManifest(manifest, { settings: [Unbounded] })).toEqual([]);
  });

  describe('with a list of allowed values', () => {
    const Scale = defineSettings({
      section: 'sample',
      values: {
        scale: setting.integer({ default: 2, minimum: 1, maximum: 4 }),
        width: setting.nullable(setting.integer({ default: 80, minimum: 80 })),
      },
    });
    const allowing = (scales: unknown, extra: Record<string, unknown> = {}): unknown => ({
      contributes: {
        configuration: {
          properties: {
            'sample.scale': { type: 'integer', default: 2, enum: scales, ...extra },
            'sample.width': { type: ['integer', 'null'], default: 80, enum: [null, 80, 120] },
          },
        },
      },
    });
    const summaries = (manifest: unknown): readonly string[] =>
      diffManifest(manifest, { settings: [Scale] }).map((mismatch) => mismatch.summary);

    it('asks for no bound that the list keeps by itself', () => {
      // The editor offers the list and nothing else, so src rejects none of it.
      expect(summaries(allowing([1, 2, 4]))).toEqual([]);
      expect(summaries(allowing([1, 2, 4], { maximum: 8 }))).toEqual([]);
    });

    it('still catches a value of the list that src rejects', () => {
      expect(summaries(allowing([1, 2, 8]))).toEqual([
        'setting "sample.scale" has no maximum in the manifest and a maximum of 4 in src',
      ]);
      expect(summaries(allowing([0, 1, 2]))).toEqual([
        'setting "sample.scale" has no minimum in the manifest and a minimum of 1 in src',
      ]);
    });

    it('takes nothing else for such a list', () => {
      for (const allowed of [[], undefined, 2, ['1', '2']]) {
        expect(summaries(allowing(allowed))).toHaveLength(2);
      }
    });
  });

  it('prints the bounds with the setting to paste', () => {
    const manifest = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, unknown> } };
    };
    delete manifest.contributes.configuration.properties['sample.limit'];

    const [missing] = diffManifest(manifest, declared);

    expect(JSON.parse(missing?.paste ?? '{}')).toEqual({
      'sample.limit': {
        type: 'integer',
        default: 10,
        minimum: 1,
        scope: 'window',
        description: '%TODO: describe this setting%',
      },
    });
  });

  it('prints the setting to paste when the manifest has none', () => {
    const manifest = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, unknown> } };
    };
    delete manifest.contributes.configuration.properties['sample.mode'];

    expect(() => {
      assertManifestMatches(manifest, declared);
    }).toThrow(/"enum": \[\s*"fast",\s*"safe"\s*\]/u);
  });

  it('treats an omitted scope as window, which is what VS Code does', () => {
    const manifest = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    for (const entry of Object.values(manifest.contributes.configuration.properties)) {
      delete entry['scope'];
    }

    expect(() => {
      assertManifestMatches(manifest, declared);
    }).not.toThrow();
  });

  it('reads the settings of every section when the manifest groups them', () => {
    const { contributes } = agreeingManifest() as {
      contributes: { configuration: { properties: Record<string, Record<string, unknown>> } };
    };
    const { 'sample.limit': limit, 'sample.mode': mode } = contributes.configuration.properties;
    // One entry per category of the Settings editor, and a list of entries is
    // how a manifest writes more than one.
    const grouped = (second: Record<string, unknown>): unknown => ({
      ...(agreeingManifest() as object),
      contributes: {
        ...contributes,
        configuration: [
          { title: 'General', properties: { 'sample.limit': limit } },
          { title: 'Advanced', properties: second },
          { title: 'No settings yet' },
        ],
      },
    });

    expect(diffManifest(grouped({ 'sample.mode': mode }), declared)).toEqual([]);

    // Both directions still work across the sections.
    const mismatches = diffManifest(
      grouped({ 'sample.mode': { ...mode, default: 'fast' }, 'sample.ghost': { type: 'boolean' } }),
      declared
    );
    expect(mismatches.map((m) => [m.direction, m.id])).toEqual([
      ['drift', 'sample.mode'],
      ['missing-in-src', 'sample.ghost'],
    ]);
  });

  it('catches a view in one place and not the other', () => {
    expect(() => {
      assertManifestMatches(agreeingManifest(), { ...declared, views: ['sample.other'] });
    }).toThrow(/"sample\.other" is registered in src[\s\S]*"sample\.tree" is contributed/u);
  });

  it('checks only what it was given', () => {
    // A consumer that declares no views should not be told its views are wrong.
    expect(() => {
      assertManifestMatches({ contributes: { views: { c: [{ id: 'x' }] } } }, {});
    }).not.toThrow();
  });

  it('survives a manifest with no contributes at all', () => {
    expect(() => {
      assertManifestMatches({}, { commands: [Refresh] });
    }).toThrow(/"sample\.refresh" is declared in src/u);
  });
});

/**
 * A setting that means "unset".
 *
 * VS Code will not accept a null default unless the manifest declares
 * `["string","null"]`, so a spec that cannot say that is a spec this assertion
 * can never agree with — which is how it was found: the first extension to
 * declare one had to normalise the manifest before it could be checked at all.
 */
describe('assertManifestMatches, on a nullable setting', () => {
  const Nullable = defineSettings({
    section: 'sample',
    values: {
      preset: setting.nullable(setting.enum({ values: ['ai'], default: 'ai' }), { default: null }),
      width: setting.nullable(setting.integer({ default: 1200 })),
    },
  });

  const manifest = (presetType: unknown, widthType: unknown): unknown => ({
    contributes: {
      configuration: {
        properties: {
          'sample.preset': {
            type: presetType,
            default: null,
            enum: [null, 'ai'],
            scope: 'window',
          },
          'sample.width': { type: widthType, default: 1200, scope: 'window' },
        },
      },
    },
  });

  it('agrees with the union type the manifest has to declare', () => {
    expect(() => {
      assertManifestMatches(manifest(['string', 'null'], ['integer', 'null']), {
        settings: [Nullable],
      });
    }).not.toThrow();
  });

  it('does not care what order the manifest lists the types in', () => {
    // `["null","string"]` and `["string","null"]` are the same schema, and a
    // reorder is not a change worth failing a build over.
    expect(() => {
      assertManifestMatches(manifest(['null', 'string'], ['null', 'integer']), {
        settings: [Nullable],
      });
    }).not.toThrow();
  });

  it('still catches a manifest that forgot the null', () => {
    expect(() => {
      assertManifestMatches(manifest('string', ['integer', 'null']), { settings: [Nullable] });
    }).toThrow(/"sample\.preset" is "string" in the manifest and \["string","null"\] in src/u);
  });

  it('prints a pasteable union type for a setting the manifest has not got', () => {
    // One key, so the reported JSON is one object and can be parsed back.
    const OnlyPreset = defineSettings({
      section: 'sample',
      values: { preset: Nullable.values.preset },
    });

    let message = '';
    try {
      assertManifestMatches({ contributes: {} }, { settings: [OnlyPreset] });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    // The JSON is meant to be pasted straight into `contributes`, so the union
    // has to survive into it — a `type` of "string" there would be wrong in the
    // one place the tool tells the reader to copy from.
    const pasted: unknown = JSON.parse(message.slice(message.indexOf('{')));
    expect(pasted).toMatchObject({
      'sample.preset': { type: ['string', 'null'], default: null, enum: [null, 'ai'] },
    });
  });
});

/**
 * The lists, read off the plan instead of written out.
 *
 * A test that names its commands, settings and views by hand is a second copy
 * of what the modules declare, and it is the copy the check trusts. These pin
 * that the plan supplies them all, so adding a command or a view to a module
 * is enough to have the manifest asked for it.
 */
describe('declaredContributions', () => {
  const Reformat = defineCommandContract({ id: 'sample.reformat' });
  const Editor = defineSettings({
    section: 'editor',
    values: { tabSize: setting.integer({ default: 4 }) },
    contributed: false,
  });

  const projects = defineModule('projects', (module): undefined => {
    module.settings.add(Options);
    module.settings.add(Editor);
    module.commands.handle(Refresh, () => undefined);
    module.treeViews.add({ id: 'sample.tree', resolveProvider: () => ({}) });
    return undefined;
  });
  const editing = defineModule('editing', (module): undefined => {
    module.commands.handle(Clear, () => undefined);
    module.commands.handleTextEditor(Reformat, () => undefined);
    module.webviews.addView({ id: 'sample.notes', resolve: () => undefined });
    module.webviews.restorePanel({ viewType: 'sample.preview', restore: () => undefined });
    // Declared, and nothing the manifest contributes: neither of these may leak
    // into the lists below.
    module.raw.register({ id: 'sample.raw', bind: () => undefined });
    module.hostedServices.add({ id: 'sample.index', start: () => undefined });
    return undefined;
  });
  const plan = compileApplication({ name: 'sample', modules: [projects, editing] });

  /** The agreeing manifest, with what the second module adds. */
  function manifestForPlan(): {
    activationEvents: string[];
    contributes: { commands: unknown[]; views: object };
  } {
    const manifest = {
      activationEvents: ['onWebviewPanel:sample.preview'],
      ...(agreeingManifest() as { contributes: { commands: unknown[]; views: object } }),
    };
    manifest.contributes.commands.push({ command: 'sample.reformat', title: 'Reformat' });
    manifest.contributes.views = {
      sampleContainer: [
        { id: 'sample.tree', name: 'Tree' },
        { id: 'sample.notes', name: 'Notes', type: 'webview' },
      ],
    };
    return manifest;
  }

  it('lists every command a module handles, text editor commands included', () => {
    expect(declaredContributions(plan).commands.map((contract) => contract.descriptor.id)).toEqual([
      'sample.refresh',
      'sample.clear',
      'sample.reformat',
    ]);
  });

  it('lists tree views and webview views, and nothing else that has an id', () => {
    expect(declaredContributions(plan).views).toEqual(['sample.tree', 'sample.notes']);
  });

  it('says which of the views are webviews, and which panels come back', () => {
    const { webviewViews, restoredPanels } = declaredContributions(plan);

    expect(webviewViews).toEqual(['sample.notes']);
    expect(restoredPanels).toEqual(['sample.preview']);
  });

  it('lists every settings group, saying which ones the extension only reads', () => {
    expect(
      declaredContributions(plan).settings.map((group) => [group.section, group.contributed])
    ).toEqual([
      ['sample', true],
      ['editor', false],
    ]);
  });

  it('is what the manifest check takes, so a plan checks itself', () => {
    expect(diffManifest(manifestForPlan(), declaredContributions(plan))).toEqual([]);
  });

  it('asks the manifest for a command the moment a module handles it', () => {
    const Archive = defineCommandContract({ id: 'sample.archive' });
    const archiving = defineModule('archiving', (module): undefined => {
      module.commands.handle(Archive, () => undefined);
      return undefined;
    });
    const grown = compileApplication({ name: 'sample', modules: [projects, editing, archiving] });

    expect(
      diffManifest(manifestForPlan(), declaredContributions(grown)).map((mismatch) => [
        mismatch.kind,
        mismatch.direction,
        mismatch.id,
      ])
    ).toEqual([['command', 'missing-in-manifest', 'sample.archive']]);
  });

  it('leaves the opt-in checks to be added beside it', () => {
    const manifest = {
      ...manifestForPlan(),
      contributes: {
        ...manifestForPlan().contributes,
        keybindings: [{ command: 'sample.gone', key: 'ctrl+alt+g' }],
      },
    };

    // Not asked for, so not checked.
    expect(diffManifest(manifest, declaredContributions(plan))).toEqual([]);
    expect(
      diffManifest(manifest, { ...declaredContributions(plan), keybindings: {} }).map(
        (mismatch) => mismatch.id
      )
    ).toEqual(['sample.gone']);
  });

  it('can be added to, for what the manifest contributes and the plan cannot know', () => {
    const manifest = manifestForPlan();
    manifest.contributes.views = {
      sampleContainer: [
        { id: 'sample.tree', name: 'Tree' },
        { id: 'sample.notes', name: 'Notes', type: 'webview' },
        // Created through a raw registration, say.
        { id: 'sample.outline', name: 'Outline' },
      ],
    };
    const declared = declaredContributions(plan);

    expect(diffManifest(manifest, declared).map((mismatch) => mismatch.id)).toEqual([
      'sample.outline',
    ]);
    expect(
      diffManifest(manifest, { ...declared, views: [...declared.views, 'sample.outline'] })
    ).toEqual([]);
  });
});

/**
 * Mistakes in a manifest that VS Code accepts.
 *
 * The extension installs, and they show when somebody uses it: a command in the
 * palette that can only fail, a tree view in the place of a webview, and a panel
 * that stays empty.
 */
describe('assertManifestMatches, on mistakes that VS Code accepts', () => {
  const OpenItem = defineCommandContract(
    { id: 'sample.openItem' },
    { args: s.tuple([s.object({ id: s.string() })]) }
  );

  function withPalette(...commandPalette: unknown[]): unknown {
    return {
      contributes: {
        commands: [{ command: 'sample.openItem', title: 'Open Item' }],
        menus: { commandPalette },
      },
    };
  }

  function withView(view: object): unknown {
    return { contributes: { views: { explorer: [{ id: 'sample.page', name: 'Page', ...view }] } } };
  }

  it('asks for a command that needs an argument to be hidden from the palette', () => {
    const commands = [OpenItem];
    const [mismatch, ...others] = diffManifest(withPalette(), { commands });

    expect(others).toEqual([]);
    expect(mismatch).toMatchObject({
      kind: 'menu',
      direction: 'missing-in-manifest',
      id: 'sample.openItem',
    });
    // Why it cannot run, in the words its caller would be told.
    expect(mismatch?.summary).toContain('(args[0]: must be an object)');
    // What it says to paste is what settles it.
    const entry: unknown = JSON.parse(mismatch?.paste ?? '');
    expect(diffManifest(withPalette(entry), { commands })).toEqual([]);
  });

  it('takes nothing but "false" for hidden, in every entry the command has', () => {
    const shown = (...whens: readonly (string | undefined)[]): readonly string[] =>
      diffManifest(
        withPalette(
          { command: 'sample.other' },
          ...whens.map((when) => ({ command: 'sample.openItem', when }))
        ),
        { commands: [OpenItem] }
      ).map((mismatch) => {
        // Another entry beside it would not take back what this one shows.
        expect(mismatch.paste).toBeUndefined();
        return `${mismatch.kind}, ${mismatch.direction}: ${mismatch.summary.split(', but ')[1] ?? ''}`;
      });

    expect(shown('false')).toEqual([]);
    expect(shown('false', ' false ')).toEqual([]);
    expect(shown('editorIsOpen')).toEqual([
      'menu, drift: contributes.menus.commandPalette shows it when "editorIsOpen"',
    ]);
    expect(shown('false', 'editorIsOpen')).toHaveLength(1);
    expect(shown(undefined)).toEqual([
      'menu, drift: contributes.menus.commandPalette shows it always',
    ]);
  });

  it('asks nothing of the palette for a command that runs without arguments', () => {
    const CopyPath = defineCommandContract(
      { id: 'sample.openItem' },
      { args: s.tuple([s.fallback(s.uri(), undefined)]) }
    );
    // Its type says that it needs one, and nothing checks it: that is not known here.
    const Unchecked = defineCommandContract<readonly [string], void>({ id: 'sample.openItem' });

    expect(diffManifest(withPalette(), { commands: [CopyPath] })).toEqual([]);
    expect(diffManifest(withPalette(), { commands: [Unchecked] })).toEqual([]);
  });

  it('counts a validator that throws as one that refuses', () => {
    const Handwritten = defineCommandContract<readonly [{ readonly id: string }], void>(
      { id: 'sample.openItem' },
      {
        args: {
          validate: (value) => {
            const [item] = value as [{ id: string }];
            if (item.id === '') {
              return { ok: false, issues: [{ message: 'must have an id' }] };
            }
            return { ok: true, value: [item] };
          },
        },
      }
    );

    expect(diffManifest(withPalette(), { commands: [Handwritten] })).toMatchObject([
      { kind: 'menu', summary: expect.stringContaining('undefined') as unknown },
    ]);
  });

  it('asks for a webview view to be one in the manifest too', () => {
    const declared = { views: ['sample.page'], webviewViews: ['sample.page'] };

    expect(diffManifest(withView({ type: 'webview' }), declared)).toEqual([]);
    for (const view of [{}, { type: 'tree' }]) {
      expect(diffManifest(withView(view), declared)).toMatchObject([
        { kind: 'view', direction: 'drift', id: 'sample.page' },
      ]);
    }
    // A list of views written by hand does not say what they are.
    expect(diffManifest(withView({}), { views: ['sample.page'] })).toEqual([]);
  });

  it('says of a missing view that it has to be a webview, so one look is enough', () => {
    const [mismatch] = diffManifest({}, { webviewViews: ['sample.page'] });

    expect(mismatch).toMatchObject({ kind: 'view', direction: 'missing-in-manifest' });
    expect(mismatch?.summary).toContain('"type": "webview"');
  });

  it('asks for the activation event of a panel that is restored', () => {
    const restoredPanels = ['sample.report', 'sample.preview'];
    const started = (...activationEvents: string[]): readonly string[] =>
      diffManifest({ activationEvents }, { restoredPanels }).map((mismatch) => {
        expect(mismatch).toMatchObject({ kind: 'activation', direction: 'missing-in-manifest' });
        expect(JSON.parse(mismatch.paste ?? '')).toBe(mismatch.id);
        return mismatch.id;
      });

    expect(started()).toEqual(['onWebviewPanel:sample.report', 'onWebviewPanel:sample.preview']);
    expect(started('onWebviewPanel:sample.report', 'onUri')).toEqual([
      'onWebviewPanel:sample.preview',
    ]);
    // Either of these starts it in every window, and the panel comes back then.
    expect(started('onStartupFinished')).toEqual([]);
    expect(started('*')).toEqual([]);
    expect(diffManifest({}, { restoredPanels })).toHaveLength(2);
  });
});

/**
 * The same comparison, as data.
 *
 * A tool that prints, counts or applies the mechanical part of the fix needs
 * more than a sentence: which contribution point, which side, which id, and
 * whether there is JSON that settles it. The assertion is built on this, so
 * the two can never disagree about what disagrees.
 */
describe('diffManifest', () => {
  const declared = { commands: [Refresh, Clear], settings: [Options], views: ['sample.tree'] };

  /** The agreeing manifest with one problem of each kind introduced. */
  function disagreeingManifest(): unknown {
    const manifest = agreeingManifest() as {
      contributes: {
        commands: unknown[];
        configuration: { properties: Record<string, Record<string, unknown>> };
        views: Record<string, unknown[]>;
      };
    };
    // One command gone, one nobody handles.
    manifest.contributes.commands = [
      { command: 'sample.refresh', title: 'Refresh' },
      { command: 'sample.ghost', title: 'Ghost' },
    ];
    // A type that drifted.
    manifest.contributes.configuration.properties['sample.limit'] = {
      type: 'number',
      default: 10,
      minimum: 1,
      scope: 'window',
    };
    // The declared view missing, an undeclared one present.
    manifest.contributes.views = { sampleContainer: [{ id: 'sample.other', name: 'Other' }] };
    return manifest;
  }

  it('returns nothing when the two agree', () => {
    expect(diffManifest(agreeingManifest(), declared)).toEqual([]);
  });

  it('reports each disagreement as data, in the order the checks run', () => {
    const mismatches = diffManifest(disagreeingManifest(), declared);

    expect(mismatches.map((m) => [m.kind, m.direction, m.id])).toEqual([
      ['command', 'missing-in-manifest', 'sample.clear'],
      ['command', 'missing-in-src', 'sample.ghost'],
      ['setting', 'drift', 'sample.limit'],
      ['view', 'missing-in-manifest', 'sample.tree'],
      ['view', 'missing-in-src', 'sample.other'],
    ]);
  });

  it('attaches the JSON to paste only where the fix is mechanical', () => {
    const mismatches = diffManifest(disagreeingManifest(), declared);
    const byId = new Map(mismatches.map((m) => [m.id, m]));

    // A missing command has a mechanical shape; the title is a placeholder.
    expect(byId.get('sample.clear')?.paste).toContain('"command": "sample.clear"');
    // A missing view needs a container, which is a decision, not a fact in src.
    expect(byId.get('sample.tree')?.paste).toBeUndefined();
    // Drift is a disagreement about a value, not an absence; there is nothing to paste.
    expect(byId.get('sample.limit')?.paste).toBeUndefined();
  });

  it('is exactly what the assertion reports, one summary per line', () => {
    const manifest = disagreeingManifest();
    const summaries = diffManifest(manifest, declared).map((m) => m.summary);

    let message = '';
    try {
      assertManifestMatches(manifest, declared);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain(`${String(summaries.length)} place(s)`);
    for (const summary of summaries) {
      expect(message).toContain(summary);
    }
  });
});

/**
 * Keybindings that bind a command nothing declares.
 *
 * VS Code checks the shape of a keybinding entry and not its command: one
 * naming an id nothing registers is accepted, given a weight, and silent when
 * the key is pressed. Renaming a command and missing the manifest is exactly
 * that, and nothing else in this file would notice.
 */
describe('assertManifestMatches, keybindings', () => {
  const declared = { commands: [Refresh, Clear], keybindings: {} };

  function withKeybindings(entries: readonly unknown[]): unknown {
    return {
      contributes: {
        commands: [
          { command: 'sample.refresh', title: 'Refresh' },
          { command: 'sample.clear', title: 'Clear' },
        ],
        keybindings: entries,
      },
    };
  }

  it('passes when every bound command is declared', () => {
    expect(() => {
      assertManifestMatches(
        withKeybindings([
          { command: 'sample.refresh', key: 'ctrl+r' },
          { command: 'sample.clear', key: 'ctrl+k', when: 'editorTextFocus' },
        ]),
        declared
      );
    }).not.toThrow();
  });

  it('names a keybinding whose command nothing declares', () => {
    expect(() => {
      assertManifestMatches(
        withKeybindings([{ command: 'sample.refrehs', key: 'ctrl+r' }]),
        declared
      );
    }).toThrow(/keybinding "sample\.refrehs" is bound/u);
  });

  it('lets a built-in through only when it is allowed', () => {
    const save = 'workbench.action.files.save';
    // Putting a key on a built-in command is a supported use of the point.
    expect(() => {
      assertManifestMatches(withKeybindings([{ command: save, key: 'ctrl+s' }]), {
        ...declared,
        keybindings: { allow: [save] },
      });
    }).not.toThrow();
    expect(() => {
      assertManifestMatches(withKeybindings([{ command: save, key: 'ctrl+s' }]), declared);
    }).toThrow(/keybinding "workbench\.action\.files\.save"/u);
  });

  it('reports once however many entries share the unresolved id', () => {
    // Two entries on one command is how a keybinding carries a `when`.
    const mismatches = diffManifest(
      withKeybindings([
        { command: 'sample.ghost', key: 'ctrl+g' },
        { command: 'sample.ghost', key: 'ctrl+g', when: 'terminalFocus' },
      ]),
      declared
    );

    expect(mismatches.map((m) => m.id)).toEqual(['sample.ghost']);
  });

  it('checks no keybindings unless asked', () => {
    expect(() => {
      assertManifestMatches(withKeybindings([{ command: 'sample.ghost', key: 'ctrl+g' }]), {
        commands: [Refresh, Clear],
      });
    }).not.toThrow();
  });

  it('runs after the other checks', () => {
    const mismatches = diffManifest(
      {
        contributes: {
          commands: [{ command: 'sample.refresh', title: 'Refresh' }],
          keybindings: [{ command: 'sample.ghost', key: 'ctrl+g' }],
        },
      },
      declared
    );

    expect(mismatches.map((m) => [m.kind, m.direction, m.id])).toEqual([
      ['command', 'missing-in-manifest', 'sample.clear'],
      ['keybinding', 'missing-in-src', 'sample.ghost'],
    ]);
  });

  it('has nothing to paste, because the fix is a decision', () => {
    const mismatches = diffManifest(
      withKeybindings([{ command: 'sample.ghost', key: 'ctrl+g' }]),
      declared
    );

    // Asserted before reading `paste`: an empty result would satisfy the
    // undefined check while proving nothing.
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]?.paste).toBeUndefined();
  });
});

/**
 * The VS Code floor.
 *
 * npm reads only the `node` and `npm` engines of a dependency, and `vsce`
 * compares an extension's `engines.vscode` with its own `@types/vscode` and
 * nothing more. An extension that keeps an older range after this package
 * raises its floor therefore installs where this package cannot run, and
 * nothing says so. The ranges here are read the way VS Code's own validator
 * reads them.
 */
describe('assertManifestMatches, engines', () => {
  const declared = { engines: true };

  // This package's own floor, read from its manifest rather than restated here:
  // a raise that misses the copy in src has to fail these tests.
  const own = (JSON.parse(readFileSync('package.json', 'utf8')) as { engines: { vscode: string } })
    .engines.vscode;
  const [major = 0, minor = 0] = own.replace(/^\D*/u, '').split('.').map(Number);
  const floor = `${String(major)}.${String(minor)}`;
  const before = `${String(major)}.${String(minor - 1)}`;

  function withEngine(vscode: unknown): unknown {
    return { engines: { vscode } };
  }

  function failing(values: readonly unknown[]): readonly unknown[] {
    return values.filter((value) => diffManifest(withEngine(value), declared).length > 0);
  }

  it('passes the range this package declares for itself', () => {
    expect(diffManifest(withEngine(own), declared)).toEqual([]);
  });

  it('names a range that admits an older VS Code, and the floor it needs', () => {
    expect(() => {
      assertManifestMatches(withEngine(`^${before}.0`), declared);
    }).toThrow(
      `engines.vscode "^${before}.0" admits VS Code ${before}.0, ` +
        `and @kkdev92/vscode-ext-kit needs VS Code ${floor}.0 or later`
    );
  });

  it('judges every form VS Code reads by the oldest version it admits', () => {
    // `^` and `>=` open the range upward, a bare version admits only itself,
    // `x` opens the part it stands in, and a dated suffix only narrows.
    const admitNothingOlder = [
      `^${floor}.0`,
      `>=${floor}.0`,
      `${floor}.0`,
      `${floor}.x`,
      `^${String(major)}.${String(minor + 1)}.0`,
      `^${floor}.0-20991231`,
      `  ^${floor}.0  `,
    ];
    const admitOlder = [
      `^${before}.0`,
      `>=${before}.9`,
      `${before}.9`,
      `^${String(major)}.x.x`,
      '^0.10.0',
    ];

    expect(failing(admitNothingOlder)).toEqual([]);
    expect(failing(admitOlder)).toEqual(admitOlder);
  });

  it('names a value VS Code would refuse to load at all', () => {
    // `*` and an `x` major are refused as not specific enough; the rest do not
    // parse. VS Code loads the extension on no version in either case.
    const refused = ['*', 'x.x.x', '0.x.x', `~${floor}.0`, floor, 'latest', '', 138, null];

    expect(
      refused.map((value) => diffManifest(withEngine(value), declared).map((m) => m.summary))
    ).toEqual(
      refused.map((value) => [
        `engines.vscode ${JSON.stringify(value)} is not a range VS Code accepts; ` +
          `@kkdev92/vscode-ext-kit needs VS Code ${floor}.0 or later`,
      ])
    );
  });

  it('names a manifest without engines.vscode', () => {
    for (const manifest of [{}, { engines: { node: '>=22.12.0' } }]) {
      expect(diffManifest(manifest, declared).map((m) => [m.kind, m.direction, m.id])).toEqual([
        ['engine', 'missing-in-manifest', 'vscode'],
      ]);
    }
  });

  it('checks no engines unless asked', () => {
    expect(diffManifest(withEngine('*'), {})).toEqual([]);
    expect(diffManifest(withEngine('*'), { engines: false })).toEqual([]);
  });

  it('runs after the other checks', () => {
    const mismatches = diffManifest(
      {
        contributes: { keybindings: [{ command: 'sample.ghost', key: 'ctrl+g' }] },
        engines: { vscode: `^${before}.0` },
      },
      { keybindings: {}, engines: true }
    );

    expect(mismatches.map((m) => [m.kind, m.direction, m.id])).toEqual([
      ['keybinding', 'missing-in-src', 'sample.ghost'],
      ['engine', 'drift', 'vscode'],
    ]);
  });

  it('has nothing to paste, because engines is not part of contributes', () => {
    const mismatches = diffManifest(withEngine(`^${before}.0`), declared);

    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]?.paste).toBeUndefined();
  });
});
