/**
 * Where the port fakes have to behave as VS Code does for a test built on them
 * to mean anything: the cases below are ones where a fake that is merely
 * convenient lets code pass that fails in a real window.
 *
 * Each case names the platform behaviour it follows. What the fakes leave out
 * on purpose is stated in their own module comments and is not asserted here.
 */
import { describe, expect, it, vi } from 'vitest';

import { createMockMemento } from '../../src/testing/mock/vscode-mock.js';

describe("the vscode mock's memento", () => {
  it('keeps an object as its JSON round trip, as VS Code does', async () => {
    const memento = createMockMemento(vi);
    const value = { names: ['a'], at: new Date(0) };

    await memento.update('key', value);
    value.names.push('b');

    expect(memento.get('key')).toEqual({ names: ['a'], at: '1970-01-01T00:00:00.000Z' });
  });
});
