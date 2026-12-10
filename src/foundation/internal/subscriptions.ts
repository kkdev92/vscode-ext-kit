/** What a platform subscription gives back: something to release, once. */
interface Releasable {
  dispose(): unknown;
}

/**
 * The subscriptions a service has handed out and not yet been given back.
 *
 * A service that passes a platform subscription to its caller gives away the
 * only way to end it. Tracking them here is what lets the service end the ones
 * still open when the application stops, so a subscription its caller forgot
 * lasts for the session rather than past it.
 */
export interface OwnedSubscriptions {
  /**
   * Subscribes, and keeps the subscription to release if its caller does not.
   *
   * The caller gets a handle that releases it once and drops it from the set,
   * so a long session that subscribes and unsubscribes does not accumulate
   * dead entries. After {@link OwnedSubscriptions.dispose} nothing would ever
   * release a new one, so `subscribe` is not called and the handle does
   * nothing.
   */
  track(subscribe: () => Releasable): { dispose(): void };
  /** Releases every subscription still open. Tracks nothing from then on. */
  dispose(): void;
}

/**
 * Creates an empty set of owned subscriptions.
 *
 * @example
 * ```ts
 * const subscriptions = createOwnedSubscriptions();
 * const handle = subscriptions.track(() => capability.onDidChangeFolders(listener));
 * handle.dispose();        // the caller is done with it
 * subscriptions.dispose(); // or the service is
 * ```
 */
export function createOwnedSubscriptions(): OwnedSubscriptions {
  const open = new Set<Releasable>();
  let disposed = false;

  return {
    track(subscribe: () => Releasable): { dispose(): void } {
      if (disposed) {
        return { dispose: () => undefined };
      }
      const registration = subscribe();
      open.add(registration);
      return {
        dispose: () => {
          if (open.delete(registration)) {
            registration.dispose();
          }
        },
      };
    },

    dispose(): void {
      disposed = true;
      for (const registration of open) {
        registration.dispose();
      }
      open.clear();
    },
  };
}
