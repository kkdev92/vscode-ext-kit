/**
 * Unit suite for the timer every caller-chosen duration goes through. It pins
 * the delays a bare `setTimeout` gets wrong: anything past 2^31 - 1 ms, and
 * `Infinity`, which the platform fires after 1 ms.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_TIMER_DELAY_MS, startTimer } from '../../../src/foundation/internal/timer.js';

describe('startTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires once after an ordinary delay', () => {
    const callback = vi.fn();
    startTimer(callback, 100);

    vi.advanceTimersByTime(99);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits out a delay longer than the platform honours', () => {
    const callback = vi.fn();
    startTimer(callback, MAX_TIMER_DELAY_MS + 1000);

    // The platform would have fired this after 1 ms.
    vi.advanceTimersByTime(MAX_TIMER_DELAY_MS);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('never fires for Infinity, and holds no timer for it', () => {
    const callback = vi.fn();
    const timer = startTimer(callback, Infinity);

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(MAX_TIMER_DELAY_MS);
    expect(callback).not.toHaveBeenCalled();
    expect(() => {
      timer.cancel();
    }).not.toThrow();
  });

  it('fires as soon as possible for a negative or NaN delay', () => {
    const negative = vi.fn();
    const notANumber = vi.fn();
    startTimer(negative, -5);
    startTimer(notANumber, Number.NaN);

    vi.advanceTimersByTime(0);
    expect(negative).toHaveBeenCalledTimes(1);
    expect(notANumber).toHaveBeenCalledTimes(1);
  });

  it('does not fire once cancelled, including between the steps of a long delay', () => {
    const short = vi.fn();
    const long = vi.fn();
    const shortTimer = startTimer(short, 100);
    const longTimer = startTimer(long, MAX_TIMER_DELAY_MS * 2);

    shortTimer.cancel();
    vi.advanceTimersByTime(MAX_TIMER_DELAY_MS);
    longTimer.cancel();
    longTimer.cancel();
    vi.advanceTimersByTime(MAX_TIMER_DELAY_MS);

    expect(short).not.toHaveBeenCalled();
    expect(long).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
