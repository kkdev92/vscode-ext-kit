/**
 * Unit suite for the emitter behind every event the framework raises itself. It
 * pins who hears a value while subscriptions come and go, and where a failure of
 * a listener ends up: with the caller of `fire`, or with nobody through
 * `announce`, and never in the way of another listener.
 */
import { describe, expect, it, vi } from 'vitest';

import { announce, createEmitter } from '../../../src/foundation/internal/emitter.js';
import { unhandledDuring } from '../../unhandled-rejections.js';

/** What `run` throws, or `undefined`. */
function thrownBy(run: () => void): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('who hears a value', () => {
  it('is everyone subscribed, in the order they came', () => {
    const emitter = createEmitter<number>();
    const heard: string[] = [];
    emitter.event((value) => heard.push(`first ${String(value)}`));
    emitter.event((value) => heard.push(`second ${String(value)}`));

    emitter.fire(1);

    expect(heard).toEqual(['first 1', 'second 1']);
  });

  it('is not one that was let go while the value was delivered', () => {
    const emitter = createEmitter<void>();
    const late = vi.fn();
    const next = vi.fn();
    const first = emitter.event(() => {
      first.dispose();
      second.dispose();
    });
    const second = emitter.event(late);
    emitter.event(next);

    emitter.fire();

    // The one that let go of both was not a reason to skip the third.
    expect(late).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('is one that came while a value was delivered, from the next one on', () => {
    const emitter = createEmitter<number>();
    const added = vi.fn();
    const first = emitter.event(() => {
      first.dispose();
      emitter.event(added);
    });

    emitter.fire(1);
    expect(added).not.toHaveBeenCalled();

    emitter.fire(2);
    expect(added).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('is a function once for each time it was subscribed', () => {
    const emitter = createEmitter<void>();
    const listener = vi.fn();
    const first = emitter.event(listener);
    emitter.event(listener);

    emitter.fire();
    expect(listener).toHaveBeenCalledTimes(2);

    // Letting go of one leaves the other, however often it is let go of.
    first.dispose();
    first.dispose();
    emitter.fire();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('is nobody once the emitter is gone, even halfway through a value', () => {
    const emitter = createEmitter<void>();
    const listener = vi.fn();
    emitter.event(() => {
      emitter.dispose();
    });
    emitter.event(listener);

    emitter.fire();
    emitter.event(listener);
    emitter.fire();

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('a listener that throws', () => {
  it('keeps the value from nobody, and fails whoever fired it', () => {
    const emitter = createEmitter<number>();
    const failure = new Error('disk full');
    const listener = vi.fn();
    emitter.event(() => {
      throw failure;
    });
    emitter.event(listener);

    expect(
      thrownBy(() => {
        emitter.fire(1);
      })
    ).toBe(failure);
    expect(listener).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('is named beside the others that threw', () => {
    const emitter = createEmitter<void>();
    const failures = [new Error('disk full'), 'no such row'];
    for (const failure of failures) {
      emitter.event(() => {
        throw failure as Error;
      });
    }

    const thrown = thrownBy(() => {
      emitter.fire();
    });

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual(failures);
    // A log shows this line and not what the error aggregates.
    expect((thrown as AggregateError).message).toBe('Listeners threw: disk full; no such row');
  });
});

describe('announce', () => {
  it('leaves a failure as a rejection that nobody handles', async () => {
    const emitter = createEmitter<number>();
    const failure = new Error('disk full');
    const listener = vi.fn();
    emitter.event(() => {
      throw failure;
    });
    emitter.event(listener);

    const unhandled = await unhandledDuring(() => {
      announce(emitter, 1);
    });

    expect(unhandled).toEqual([failure]);
    expect(unhandled[0]).toBe(failure);
    expect(listener).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('leaves nothing behind when every listener is content', async () => {
    const emitter = createEmitter<number>();
    const listener = vi.fn();
    emitter.event(listener);

    const unhandled = await unhandledDuring(() => {
      announce(emitter, 1);
    });

    expect(unhandled).toEqual([]);
    expect(listener).toHaveBeenCalledExactlyOnceWith(1);
  });
});
