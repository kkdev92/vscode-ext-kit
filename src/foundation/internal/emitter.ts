/**
 * @packageDocumentation
 * Minimal event emitter for the vscode-free core, and the delivery that
 * everything here with listeners shares.
 *
 * A listener that throws keeps the value from nobody. Where the failure goes
 * depends on who raised the event:
 *
 * - Under an event of the platform, `fire` throws it on, and VS Code writes it to
 *   its log. A fake's control fails the test that used it.
 * - In the middle of the framework's own work there is no such caller, only one
 *   whose work was a success: a value that was stored, a view that is open.
 *   `announce` leaves the failure to nobody in particular.
 */

/**
 * Raises an event to whoever subscribed.
 *
 * Subscriptions come and go while a value is delivered, and the rules for that
 * are the ones VS Code's own `EventEmitter` has: whoever was let go of is not
 * called any more, whoever came waits for the next value, and neither makes
 * anyone else be skipped.
 */
export interface Emitter<T> {
  /** Subscribes. The returned disposable detaches exactly this subscription. */
  event(listener: (value: T) => void): { dispose(): void };
  /**
   * Hands `value` to every subscription, then throws what failed: the one
   * failure as it is, several as an `AggregateError`.
   */
  fire(value: T): void;
  /** Detaches every listener. Further `fire` calls do nothing. */
  dispose(): void;
}

/**
 * Makes `call` for each of `listeners`, then throws what failed. `who` starts
 * the message for several failures.
 */
export function deliver<L>(
  listeners: ReadonlySet<L>,
  call: (listener: L) => void,
  who: string
): void {
  const failures: unknown[] = [];
  for (const listener of [...listeners]) {
    if (!listeners.has(listener)) {
      continue;
    }
    try {
      call(listener);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 1) {
    // A log shows the message of an error and not what it aggregates.
    const reasons = failures.map((failure) =>
      failure instanceof Error ? failure.message : String(failure)
    );
    throw new AggregateError(failures, `${who} threw: ${reasons.join('; ')}`);
  }
  if (failures.length === 1) {
    throw failures[0];
  }
}

/**
 * Creates an {@link Emitter}.
 *
 * @example
 * ```ts
 * const changed = createEmitter<string>();
 * const subscription = changed.event((key) => refresh(key));
 * changed.fire('preferences');
 * subscription.dispose();
 * ```
 */
export function createEmitter<T>(): Emitter<T> {
  // An entry for each subscription, so that a function subscribed twice is
  // called twice, and letting go of one leaves the other.
  const subscriptions = new Set<{ readonly listener: (value: T) => void }>();
  let disposed = false;

  return {
    event(listener: (value: T) => void): { dispose(): void } {
      const subscription = { listener };
      if (!disposed) {
        subscriptions.add(subscription);
      }
      return {
        dispose(): void {
          subscriptions.delete(subscription);
        },
      };
    },

    fire(value: T): void {
      deliver(
        subscriptions,
        ({ listener }) => {
          listener(value);
        },
        'Listeners'
      );
    },

    dispose(): void {
      disposed = true;
      subscriptions.clear();
    },
  };
}

/**
 * Fires `emitter` for something that is done already, so that a listener that
 * throws does not make it look as if it had failed.
 *
 * The failure becomes a rejection that nobody handles, as that of an `async`
 * listener is by itself. VS Code writes those to its log about a second later,
 * and a test run fails on them.
 */
export function announce<T>(emitter: Pick<Emitter<T>, 'fire'>, value: T): void {
  // The executor runs at once, and what it throws rejects the promise.
  void new Promise<void>((resolve) => {
    emitter.fire(value);
    resolve();
  });
}
