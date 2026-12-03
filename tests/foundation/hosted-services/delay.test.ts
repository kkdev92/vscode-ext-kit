/**
 * Unit suite for the cancellable delay a hosted service loop waits on. It pins
 * early wake-up on abort, timer cleanup, and delays the platform timer cannot
 * hold: a loop that sleeps "until stopped" must not spin.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { delayWithSignal } from '../../../src/foundation/hosted-services/definition.js';

afterEach(() => {
  vi.useRealTimers();
});

/** Reports whether a promise has settled, without waiting for it. */
const tracked = (promise: Promise<void>): { readonly done: boolean } => {
  const state = { done: false };
  void promise.then(() => {
    state.done = true;
  });
  return state;
};

describe('delayWithSignal', () => {
  it('resolves after the delay', async () => {
    vi.useFakeTimers();
    const state = tracked(delayWithSignal(100, new AbortController().signal));

    await vi.advanceTimersByTimeAsync(99);
    expect(state.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.done).toBe(true);
  });

  it('resolves at once when the signal aborts, and leaves no timer behind', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const state = tracked(delayWithSignal(60_000, controller.signal));

    controller.abort();
    await vi.advanceTimersByTimeAsync(0);

    expect(state.done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  // "Sleep until the application stops." A bare platform timer fires this
  // after 1 ms, which turns the loop around it into a busy one.
  it('waits for the signal alone when the delay is Infinity', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const state = tracked(delayWithSignal(Infinity, controller.signal));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.done).toBe(false);

    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
  });

  it('waits out a delay longer than a platform timer honours', async () => {
    vi.useFakeTimers();
    const state = tracked(delayWithSignal(2 ** 31 + 1000, new AbortController().signal));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.done).toBe(false);
    await vi.advanceTimersByTimeAsync(2 ** 31);
    expect(state.done).toBe(true);
  });
});
