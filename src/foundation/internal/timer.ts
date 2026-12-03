/**
 * A timer that honours the delay it was given.
 *
 * A platform timer holds its delay in a 32-bit signed integer. Past that —
 * 2^31 - 1 ms, about 24.8 days — Node warns and fires after 1 ms, and a
 * browser wraps around; `Infinity` gets the same treatment. So "no time limit"
 * written as `Infinity`, or a backoff that grew past the limit, turns into an
 * immediate expiry: a timeout that fires before the work could have started,
 * a wait that does not wait.
 *
 * Every duration a caller chooses goes through here instead of straight into
 * `setTimeout`.
 */

/** The longest delay a platform timer honours: 2^31 - 1 ms. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** A started timer. */
export interface TimerHandle {
  /** Stops the timer. Safe to call more than once, and after it fired. */
  cancel(): void;
}

/**
 * Calls `callback` once, `delayMs` from now.
 *
 * A delay beyond {@link MAX_TIMER_DELAY_MS} is waited out in steps rather than
 * cut short. `Infinity` never fires and holds no timer. `NaN` and negative
 * delays fire as soon as possible, which is what the platform does with them.
 *
 * @example
 * ```ts
 * const timer = startTimer(() => controller.abort(), options.timeoutMs);
 * try {
 *   await work(controller.signal);
 * } finally {
 *   timer.cancel();
 * }
 * ```
 */
export function startTimer(callback: () => void, delayMs: number): TimerHandle {
  if (delayMs === Infinity) {
    return { cancel: () => undefined };
  }

  let remaining = delayMs > 0 ? delayMs : 0;
  let handle: ReturnType<typeof setTimeout> | undefined;

  const arm = (): void => {
    const step = Math.min(remaining, MAX_TIMER_DELAY_MS);
    remaining -= step;
    handle = setTimeout(() => {
      if (remaining > 0) {
        arm();
        return;
      }
      handle = undefined;
      callback();
    }, step);
  };
  arm();

  return {
    cancel(): void {
      remaining = 0;
      if (handle !== undefined) {
        clearTimeout(handle);
        handle = undefined;
      }
    },
  };
}
