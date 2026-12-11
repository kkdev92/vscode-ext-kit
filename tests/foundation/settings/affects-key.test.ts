/**
 * SettingsChangeEvent.affectsKey behavior tests using a hand-fired
 * SettingsCapability. The accessor is real; the capability answers `affects`
 * from the keys a test names, on dot-segment boundaries as the platform does,
 * and narrows a scoped question to the keys the test says moved for that
 * scope. Which keys VS Code names for a real change is the Extension Host
 * lane's to settle.
 */
import { describe, expect, it } from 'vitest';

import { createNoopLogger } from '../../../src/foundation/logging/logger.js';
import type {
  PlatformRegistration,
  SettingsCapability,
  SettingsChangeSource,
  SettingsScope,
} from '../../../src/foundation/platform/ports.js';
import { createSettingsAccessor } from '../../../src/foundation/settings/accessor.js';
import type { SettingsChangeEvent } from '../../../src/foundation/settings/accessor.js';
import { SettingsValidationPolicy, setting } from '../../../src/foundation/settings/definition.js';
import type { SettingsValues } from '../../../src/foundation/settings/definition.js';

const SECTION = 'demo';

const specs = {
  limit: setting.number({ default: 0, scope: 'resource' }),
  // Shares a string prefix with `limit`, and is another key.
  limitExtra: setting.number({ default: 0 }),
  mode: setting.string({ default: 'fast' }),
  'deep.flag': setting.boolean({ default: false }),
  'deep.other': setting.boolean({ default: false }),
};

type Values = SettingsValues<typeof specs>;

const folder = (name: string): SettingsScope => ({
  resource: { scheme: 'file', path: `/${name}`, toString: () => `file:///${name}` },
});

/** Whether a changed path is the asked one or sits under it. */
const under = (changed: string, asked: string): boolean =>
  changed === asked || changed.startsWith(`${asked}.`);

/**
 * A capability a test fires changes through by hand.
 *
 * `named` are the paths the change reports. A question with a scope is
 * narrowed the way the platform narrows it, to whether what the asked path
 * reads for that scope moved: `moved` lists the paths that did, per resource,
 * and a scope it does not list had nothing move.
 */
function firingCapability(values: Record<string, unknown> = {}) {
  const reads: string[] = [];
  const asked: { readonly path: string; readonly scope: SettingsScope | undefined }[] = [];
  const listeners: ((source: SettingsChangeSource) => void)[] = [];
  const capability: SettingsCapability = {
    read<T>(_section: string, key: string): T | undefined {
      reads.push(key);
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
    update: () => Promise.resolve(),
    onDidChange(listener): PlatformRegistration {
      listeners.push(listener);
      return { dispose: () => undefined };
    },
  };
  return {
    capability,
    reads,
    asked,
    fire: (named: readonly string[], moved: Readonly<Record<string, readonly string[]>> = {}) => {
      const source: SettingsChangeSource = {
        affects: (path, scope) => {
          asked.push({ path, scope });
          if (!named.some((changed) => under(changed, path))) {
            return false;
          }
          if (scope === undefined) {
            return true;
          }
          const here = moved[scope.resource?.toString() ?? ''] ?? [];
          // What a path reads moves when a path under it moved, or when one
          // above it did and carried it along.
          return here.some((changed) => under(changed, path) || under(path, changed));
        },
      };
      for (const listener of [...listeners]) {
        listener(source);
      }
    },
  };
}

/** Subscribes, fires one change, and hands back the event the listener got. */
function changeEvent(
  named: readonly string[],
  moved?: Readonly<Record<string, readonly string[]>>,
  policy: SettingsValidationPolicy = SettingsValidationPolicy.Lenient,
  values?: Record<string, unknown>
) {
  const fired = firingCapability(values);
  const accessor = createSettingsAccessor({
    definition: { section: SECTION, values: specs, policy },
    capability: fired.capability,
    logger: createNoopLogger(),
  });
  const events: SettingsChangeEvent<Values>[] = [];
  const subscription = accessor.onDidChange((event) => events.push(event));
  fired.reads.length = 0;
  fired.fire(named, moved);
  subscription.dispose();
  accessor.dispose();

  const event = events[0];
  if (event === undefined) {
    throw new Error(`no change was delivered for ${named.join(', ')}`);
  }
  expect(events).toHaveLength(1);
  return { event, reads: fired.reads, asked: fired.asked };
}

/** The keys of the section a change event says it concerns. */
const concerned = (event: SettingsChangeEvent<Values>, scope?: SettingsScope): string[] =>
  (Object.keys(specs) as (keyof Values)[]).filter((key) => event.affectsKey(key, scope));

describe('a settings change, asked about one key', () => {
  it('says yes for the key the change names and no for the others', () => {
    const { event } = changeEvent([`${SECTION}.mode`]);

    expect(event.affectsKey('mode')).toBe(true);
    expect(concerned(event)).toEqual(['mode']);
  });

  it('says yes for each key of a change that names several', () => {
    const { event } = changeEvent([`${SECTION}.mode`, 'other.section.key', `${SECTION}.limit`]);

    expect(concerned(event)).toEqual(['limit', 'mode']);
  });

  it('does not take a key that shares a prefix for the key', () => {
    expect(concerned(changeEvent([`${SECTION}.limitExtra`]).event)).toEqual(['limitExtra']);
    expect(concerned(changeEvent([`${SECTION}.limit`]).event)).toEqual(['limit']);
  });

  it('answers for a key with a dot in it', () => {
    expect(concerned(changeEvent([`${SECTION}.deep.flag`]).event)).toEqual(['deep.flag']);
  });

  // A value written on the section as one object is reported as the section,
  // and names none of its keys. It may have carried any of them.
  it('counts a change reported on the section itself for every key', () => {
    const { event } = changeEvent([SECTION]);

    expect(concerned(event)).toEqual(Object.keys(specs));
  });

  // The same one level down: an object written at `deep` names neither
  // `deep.flag` nor `deep.other`, and the event cannot say what it held.
  it('counts a change reported between the section and its keys for every key', () => {
    const { event } = changeEvent([`${SECTION}.deep`]);

    expect(concerned(event)).toEqual(Object.keys(specs));
  });

  it('counts a change to a key the definition does not declare for every key', () => {
    const { event } = changeEvent([`${SECTION}.undeclared`]);

    expect(concerned(event)).toEqual(Object.keys(specs));
  });

  it('reads no setting to answer', () => {
    const { event, reads } = changeEvent([`${SECTION}.mode`]);

    concerned(event);

    expect(reads).toEqual([]);
  });

  it('answers under the strict policy while a value is invalid', () => {
    const { event } = changeEvent(
      [`${SECTION}.limit`],
      undefined,
      SettingsValidationPolicy.Strict,
      {
        limit: 'not a number',
        mode: 7,
      }
    );

    expect(() => event.read()).toThrow();
    expect(concerned(event)).toEqual(['limit']);
  });

  it('refuses a key the definition does not have, where it is written', () => {
    const { event } = changeEvent([`${SECTION}.mode`]);

    // @ts-expect-error the key is not part of the definition
    expect(event.affectsKey('missing')).toBe(false);
  });
});

describe('a settings change, asked about one key for a scope', () => {
  const A = folder('a');
  const B = folder('b');

  it('asks the platform with the scope it was given', () => {
    const { event, asked } = changeEvent([`${SECTION}.limit`], {
      'file:///a': [`${SECTION}.limit`],
    });
    asked.length = 0;

    event.affectsKey('limit', A);
    event.affectsKey('limit');

    expect(asked.filter(({ path }) => path === `${SECTION}.limit`)).toEqual([
      { path: `${SECTION}.limit`, scope: A },
      { path: `${SECTION}.limit`, scope: undefined },
    ]);
  });

  it('says yes only where what the key reads moved', () => {
    const { event } = changeEvent([`${SECTION}.limit`], { 'file:///a': [`${SECTION}.limit`] });

    expect(event.affectsKey('limit')).toBe(true);
    expect(event.affectsKey('limit', A)).toBe(true);
    expect(event.affectsKey('limit', B)).toBe(false);
    expect(concerned(event, A)).toEqual(['limit']);
    expect(concerned(event, B)).toEqual([]);
  });

  // Both keys are named, each for another folder. Neither is a change where
  // only the other one moved.
  it('says no for a key the change names when only a sibling moved there', () => {
    const { event } = changeEvent([`${SECTION}.limit`, `${SECTION}.mode`], {
      'file:///a': [`${SECTION}.limit`],
      'file:///b': [`${SECTION}.mode`],
    });

    expect(concerned(event)).toEqual(['limit', 'mode']);
    expect(concerned(event, A)).toEqual(['limit']);
    expect(concerned(event, B)).toEqual(['mode']);
  });

  it('counts a change reported on the section only where the section moved', () => {
    const { event } = changeEvent([SECTION], { 'file:///a': [SECTION] });

    expect(concerned(event, A)).toEqual(Object.keys(specs));
    expect(concerned(event, B)).toEqual([]);
  });

  // A declared key is named, and it moved for another folder. What moved here
  // sits under the section and is no declared key, so it may have carried any.
  it('counts what no declared key accounts for under a scope for every key', () => {
    const { event } = changeEvent([`${SECTION}.mode`, `${SECTION}.undeclared`], {
      'file:///a': [`${SECTION}.undeclared`],
      'file:///b': [`${SECTION}.mode`],
    });

    expect(concerned(event, A)).toEqual(Object.keys(specs));
    expect(concerned(event, B)).toEqual(['mode']);
  });
});
