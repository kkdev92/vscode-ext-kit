/**
 * Whether a settings accessor hears a change the platform does not attribute
 * to its section. The accessor is real; the capability answers `affects` the
 * way VS Code was read and measured to: the changed keys are searched for the
 * first one that starts with the asked path, and the answer is yes only if
 * that one is the path or sits under it. A change that lists `demoExtra.flag`
 * ahead of `demo.limit` therefore answers no for `demo` and yes for
 * `demo.limit`. That the real platform answers so is the Extension Host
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
  mode: setting.string({ default: 'fast' }),
};

type Values = SettingsValues<typeof specs>;

const folder = (name: string): SettingsScope => ({
  resource: { scheme: 'file', path: `/${name}`, toString: () => `file:///${name}` },
});

/** A key of another section, whose name is this section's with more on the end. */
const NEIGHBOUR = 'demoExtra.flag';

/**
 * A capability a test fires changes through by hand.
 *
 * `named` are the keys the change lists, in order. A question with a scope is
 * narrowed, after the search, to whether the asked path moved for that scope:
 * `moved` lists the paths that did, per resource.
 */
function firingCapability(values: Record<string, unknown> = {}) {
  const reads: string[] = [];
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
  const sourceFor = (
    named: readonly string[],
    moved: Readonly<Record<string, readonly string[]>>
  ): SettingsChangeSource => ({
    affects: (path, scope) => {
      const first = named.find((changed) => changed.startsWith(path));
      if (first === undefined || !(first === path || first.startsWith(`${path}.`))) {
        return false;
      }
      if (scope === undefined) {
        return true;
      }
      const here = moved[scope.resource?.toString() ?? ''] ?? [];
      return here.some(
        (changed) =>
          changed === path || changed.startsWith(`${path}.`) || path.startsWith(`${changed}.`)
      );
    },
  });
  return {
    capability,
    values,
    reads,
    sourceFor,
    fire: (named: readonly string[], moved: Readonly<Record<string, readonly string[]>> = {}) => {
      const source = sourceFor(named, moved);
      for (const listener of [...listeners]) {
        listener(source);
      }
    },
  };
}

function accessorOver(values: Record<string, unknown> = {}) {
  const platform = firingCapability(values);
  const accessor = createSettingsAccessor({
    definition: { section: SECTION, values: specs, policy: SettingsValidationPolicy.Lenient },
    capability: platform.capability,
    logger: createNoopLogger(),
  });
  return { ...platform, accessor };
}

describe('a change that lists a neighbouring section ahead of this one', () => {
  it('is one the stand-in answers no to for the section and yes to for the key', () => {
    // The premise of every case below. Without it they would pass on an
    // accessor that asks about the section alone.
    const { sourceFor } = accessorOver();

    const shadowed = sourceFor([NEIGHBOUR, 'demo.limit'], {});
    expect(shadowed.affects('demo')).toBe(false);
    expect(shadowed.affects('demo.limit')).toBe(true);

    const inOrder = sourceFor(['demo.limit', NEIGHBOUR], {});
    expect(inOrder.affects('demo')).toBe(true);
  });

  it('drops the cached snapshot, so the next read returns the new value', () => {
    const { accessor, values, fire } = accessorOver({ limit: 1 });
    expect(accessor.read().get('limit')).toBe(1);

    values['limit'] = 2;
    fire([NEIGHBOUR, 'demo.limit']);

    expect(accessor.read().get('limit')).toBe(2);
  });

  it('reaches a listener, which hears which key it was about', () => {
    const { accessor, fire } = accessorOver();
    const heard: SettingsChangeEvent<Values>[] = [];
    accessor.onDidChange((event) => heard.push(event));

    fire([NEIGHBOUR, 'demo.limit']);

    expect(heard).toHaveLength(1);
    expect(heard[0]?.affects()).toBe(true);
    expect(heard[0]?.affectsKey('limit')).toBe(true);
    expect(heard[0]?.affectsKey('mode')).toBe(false);
  });

  it('reaches a watch on the key that moved', () => {
    const { accessor, values, fire } = accessorOver({ limit: 1 });
    const delivered: number[] = [];
    accessor.watch('limit', undefined, (value) => delivered.push(value));

    values['limit'] = 2;
    fire([NEIGHBOUR, 'demo.limit']);
    values['limit'] = 3;
    fire([NEIGHBOUR, 'demo.limit']);

    expect(delivered).toEqual([2, 3]);
  });

  it('is narrowed to the scope where the key moved', () => {
    const { accessor, values, fire } = accessorOver({ limit: 1 });
    const heard: SettingsChangeEvent<Values>[] = [];
    accessor.onDidChange((event) => heard.push(event));
    const inA: number[] = [];
    const inB: number[] = [];
    accessor.watch('limit', folder('a'), (value) => inA.push(value));
    accessor.watch('limit', folder('b'), (value) => inB.push(value));

    values['limit'] = 2;
    fire([NEIGHBOUR, 'demo.limit'], { 'file:///a': ['demo.limit'] });

    expect(heard).toHaveLength(1);
    expect(heard[0]?.affects(folder('a'))).toBe(true);
    expect(heard[0]?.affects(folder('b'))).toBe(false);
    expect(heard[0]?.affectsKey('limit', folder('a'))).toBe(true);
    expect(heard[0]?.affectsKey('limit', folder('b'))).toBe(false);
    expect(inA).toEqual([2]);
    expect(inB).toEqual([]);
  });

  it('is heard the same way with the keys listed the other way round', () => {
    const { accessor, values, fire } = accessorOver({ limit: 1 });
    const heard: SettingsChangeEvent<Values>[] = [];
    accessor.onDidChange((event) => heard.push(event));
    expect(accessor.read().get('limit')).toBe(1);

    values['limit'] = 2;
    fire(['demo.limit', NEIGHBOUR]);

    expect(heard).toHaveLength(1);
    expect(heard[0]?.affectsKey('limit')).toBe(true);
    expect(accessor.read().get('limit')).toBe(2);
  });
});

describe('a change that names only the neighbouring section', () => {
  it('reaches no listener and no watch, and leaves the cached snapshot alone', () => {
    const { accessor, reads, fire } = accessorOver({ limit: 1 });
    let heard = 0;
    let delivered = 0;
    accessor.onDidChange(() => {
      heard += 1;
    });
    accessor.watch('limit', undefined, () => {
      delivered += 1;
    });
    accessor.read();
    const readsBefore = reads.length;

    fire([NEIGHBOUR]);
    accessor.read();

    expect(heard).toBe(0);
    expect(delivered).toBe(0);
    expect(reads).toHaveLength(readsBefore);
  });
});
