/**
 * Unit suite for the set a service keeps of the subscriptions it has handed
 * out. It pins who releases one and how often: the caller through its handle,
 * the service for whatever is still open when it stops, and neither twice.
 */
import { describe, expect, it, vi } from 'vitest';

import { createOwnedSubscriptions } from '../../../src/foundation/internal/subscriptions.js';

describe('createOwnedSubscriptions', () => {
  it('subscribes at once and hands back a handle that releases the subscription', () => {
    const subscriptions = createOwnedSubscriptions();
    const release = vi.fn();
    const subscribe = vi.fn(() => ({ dispose: release }));

    const handle = subscriptions.track(subscribe);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();

    handle.dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases a subscription once, however often its handle is disposed', () => {
    const subscriptions = createOwnedSubscriptions();
    const release = vi.fn();
    const handle = subscriptions.track(() => ({ dispose: release }));

    handle.dispose();
    handle.dispose();

    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases what is still open when it is disposed, and leaves alone what its caller released', () => {
    const subscriptions = createOwnedSubscriptions();
    const released: string[] = [];
    const returned = subscriptions.track(() => ({
      dispose: () => released.push('returned'),
    }));
    subscriptions.track(() => ({ dispose: () => released.push('forgotten') }));
    subscriptions.track(() => ({ dispose: () => released.push('also forgotten') }));

    returned.dispose();
    subscriptions.dispose();

    // The first is not released a second time: the set dropped it when its
    // caller gave it back, which is also what keeps a long session that
    // subscribes and unsubscribes from holding on to every one it ever made.
    expect(released).toEqual(['returned', 'forgotten', 'also forgotten']);
  });

  it('does nothing when a handle is disposed after the set was', () => {
    const subscriptions = createOwnedSubscriptions();
    const release = vi.fn();
    const handle = subscriptions.track(() => ({ dispose: release }));

    subscriptions.dispose();
    handle.dispose();
    subscriptions.dispose();

    expect(release).toHaveBeenCalledTimes(1);
  });

  it('subscribes to nothing once it has been disposed', () => {
    const subscriptions = createOwnedSubscriptions();
    subscriptions.dispose();
    const subscribe = vi.fn(() => ({ dispose: vi.fn() }));

    // Nothing would ever release it, so it is never made. The handle is still
    // a handle: code that runs late disposes it like any other.
    const handle = subscriptions.track(subscribe);

    expect(subscribe).not.toHaveBeenCalled();
    expect(() => {
      handle.dispose();
    }).not.toThrow();
  });
});
