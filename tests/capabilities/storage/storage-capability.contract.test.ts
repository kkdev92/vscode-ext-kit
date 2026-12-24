/**
 * Shared port-contract suite run against both the observable fake and the real
 * VS Code adapter over a faithful context stub. It ensures unit/Test Host tests
 * and production agree on scope separation, deletion, structured values,
 * secret events, and sync-key replacement. A one-sided failure means the fake
 * or adapter has drifted from the common `StorageCapability` contract.
 */
import { describe, expect, it, vi } from 'vitest';

import type {
  SecretsCapability,
  StorageCapability,
} from '../../../src/foundation/platform/ports.js';
import { unhandledDuring } from '../../unhandled-rejections.js';

// A stand-in for the ExtensionContext state surface, mirroring the real
// semantics: Memento.get is synchronous, update(key, undefined) removes the key
// from keys(), an object is kept as its JSON round trip (VS Code's
// extHostMemento does that in `update`), setKeysForSync replaces its entire
// argument, and
// secrets.onDidChange fires with the key on both store and delete.
const vscodeMock = vi.hoisted(() => {
  const makeMemento = () => {
    const entries = new Map<string, unknown>();
    return {
      get: (key: string) => entries.get(key),
      update: (key: string, value: unknown) => {
        if (value === undefined) {
          entries.delete(key);
        } else if (value !== null && typeof value === 'object') {
          entries.set(key, JSON.parse(JSON.stringify(value)) as unknown);
        } else {
          entries.set(key, value);
        }
        return Promise.resolve();
      },
      keys: () => [...entries.keys()],
    };
  };

  const secretEntries = new Map<string, string>();
  const secretListeners = new Set<(event: { key: string }) => void>();
  const fireSecret = (key: string) => {
    for (const listener of [...secretListeners]) {
      try {
        listener({ key });
      } catch {
        // VS Code writes it to its log and goes on to the next listener.
      }
    }
  };

  let syncedKeys: readonly string[] = [];

  const context = {
    globalState: Object.assign(makeMemento(), {
      setKeysForSync: (keys: readonly string[]) => {
        syncedKeys = [...keys];
      },
    }),
    workspaceState: makeMemento(),
    secrets: {
      get: (key: string) => Promise.resolve(secretEntries.get(key)),
      store: (key: string, value: string) => {
        secretEntries.set(key, value);
        fireSecret(key);
        return Promise.resolve();
      },
      delete: (key: string) => {
        secretEntries.delete(key);
        fireSecret(key);
        return Promise.resolve();
      },
      keys: () => Promise.resolve([...secretEntries.keys()]),
      onDidChange: (listener: (event: { key: string }) => void) => {
        secretListeners.add(listener);
        return {
          dispose: () => {
            secretListeners.delete(listener);
          },
        };
      },
    },
    _syncedKeys: () => syncedKeys,
  };

  return { context, module: {} };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeStorageCapability, createVSCodeSecretsCapability } =
  await import('../../../src/vscode/capabilities/storage.js');
const { createFakeStorage, createFakeSecrets } =
  await import('../../../src/testing/fakes/fake-storage.js');

/** Defines identical storage assertions for every port implementation. */
function describeStorageCapability(name: string, create: () => StorageCapability): void {
  describe(name, () => {
    it('keeps global and workspace state separate', async () => {
      const capability = create();

      await capability.global.update('key', 'global-value');
      await capability.workspace.update('key', 'workspace-value');

      expect(capability.global.get('key')).toBe('global-value');
      expect(capability.workspace.get('key')).toBe('workspace-value');
    });

    it('removes a key from keys() when updated to undefined', async () => {
      const capability = create();

      await capability.global.update('key', 1);
      expect(capability.global.keys()).toContain('key');

      await capability.global.update('key', undefined);
      expect(capability.global.get('key')).toBeUndefined();
      expect(capability.global.keys()).not.toContain('key');
    });

    it('stores structured values verbatim', async () => {
      const capability = create();
      const envelope = { v: 2, value: { nested: [1, 2] }, expiresAt: 99 };

      await capability.global.update('key', envelope);

      expect(capability.global.get('key')).toEqual(envelope);
    });

    it('keeps what was written, not the object that was passed', async () => {
      const capability = create();
      const value = { names: ['a'] };

      await capability.global.update('key', value);
      value.names.push('b');

      expect(capability.global.get('key')).toEqual({ names: ['a'] });
    });

    it('returns what JSON keeps of a value, as a reload would', async () => {
      const capability = create();

      await capability.workspace.update('key', {
        at: new Date(0),
        seen: new Set(['a']),
        skipped: undefined,
      });

      const stored = capability.workspace.get<Record<string, unknown>>('key');
      expect(stored).toEqual({ at: '1970-01-01T00:00:00.000Z', seen: {} });
      expect(Object.keys(stored ?? {})).toEqual(['at', 'seen']);
    });
  });
}

/** Defines identical secret assertions for every port implementation. */
function describeSecretsCapability(name: string, create: () => SecretsCapability): void {
  describe(name, () => {
    it('round-trips values and lists keys', async () => {
      const capability = create();

      await capability.store('a', '1');
      expect(await capability.get('a')).toBe('1');
      expect(await capability.keys()).toContain('a');

      await capability.delete('a');
      expect(await capability.get('a')).toBeUndefined();
    });

    it('fires onDidChange with the key on store and on delete', async () => {
      const capability = create();
      const seen: string[] = [];
      const subscription = capability.onDidChange((key) => seen.push(key));

      await capability.store('a', '1');
      await capability.delete('a');
      subscription.dispose();
      await capability.store('b', '2');

      expect(seen).toEqual(['a', 'a']);
    });

    it('fails no write, and keeps the key from nobody, when a listener throws', async () => {
      const capability = create();
      const seen: string[] = [];
      const subscriptions = [
        capability.onDidChange(() => {
          throw new Error('the view is gone');
        }),
        capability.onDidChange((key) => seen.push(key)),
      ];

      await unhandledDuring(async () => {
        await capability.store('a', '1');
        await capability.delete('a');
      });

      expect(seen).toEqual(['a', 'a']);
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
    });
  });
}

describe('StorageCapability contract', () => {
  describeStorageCapability('FakeStorage', () => createFakeStorage());
  describeStorageCapability('VS Code adapter', () =>
    createVSCodeStorageCapability(vscodeMock.context as never)
  );
});

describe('SecretsCapability contract', () => {
  describeSecretsCapability('FakeSecrets', () => createFakeSecrets());
  describeSecretsCapability('VS Code adapter', () =>
    createVSCodeSecretsCapability(vscodeMock.context as never)
  );
});

describe('VS Code adapter specifics', () => {
  it('setKeysForSync passes the full set through', () => {
    const capability = createVSCodeStorageCapability(vscodeMock.context as never);

    capability.setKeysForSync(['a', 'b']);

    expect(vscodeMock.context._syncedKeys()).toEqual(['a', 'b']);
  });
});
