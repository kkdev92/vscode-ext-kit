import { startTimer } from '../internal/timer.js';
import type { Logger } from '../logging/logger.js';
import type { ResourceScope } from '../resources/resource-scope.js';
import type { ServiceMap } from '../services/token.js';

/** Context for starting or running a hosted service during the Application lifetime. */
export interface HostedServiceContext {
  /**
   * Aborts when the application begins stopping, and when activation ends
   * without completing after this service started. Pass it to work that can be
   * cancelled.
   *
   * To release something, hand it to `resources`. A listener on the signal is
   * never called when it is added after an `await` during which the signal
   * aborted.
   */
  readonly signal: AbortSignal;
  /**
   * Owns what the service opens and needs until the application stops, such as a
   * subscription or a connection.
   *
   * Everything in it is then released in reverse order, after the service's
   * `stop`. What a background loop opened goes last, once every service has
   * stopped and the loop has ended. A `start` that throws gets no `stop`, and
   * what it had opened is released as well.
   *
   * @example
   * ```ts
   * module.hostedServices.add({
   *   id: 'projects.folders',
   *   inject: { workspace: Workspace },
   *   start: ({ logger, resources }, { workspace }) => {
   *     resources.own(workspace.onDidChangeFolders(() => logger.info('Folders changed.')));
   *   },
   * });
   * ```
   */
  readonly resources: ResourceScope;
  /** Logger scoped to this hosted service. */
  readonly logger: Logger;
  /**
   * Cancellation-aware delay. Resolves early when the signal aborts, so a
   * background loop never keeps the host waiting on a timer.
   */
  readonly delay: (milliseconds: number) => Promise<void>;
}

/**
 * Context for stopping a hosted service.
 *
 * Deliberately carries no UI capability: VS Code APIs may already be unavailable
 * during shutdown, and there is a hard budget to respect.
 */
export interface HostedServiceStopContext {
  /** Already aborted; cleanup may pass it to work that accepts cancellation. */
  readonly signal: AbortSignal;
  /** Logger scoped to this hosted service. */
  readonly logger: Logger;
  /** Milliseconds left in the shared shutdown budget, recomputed on each call. */
  readonly remainingMs: () => number;
}

/**
 * A long-lived piece of application work with an explicit lifecycle.
 *
 * Async initialisation belongs here rather than in a service factory, which is
 * why factories are required to be synchronous.
 */
export interface HostedServiceDefinition {
  /** Unique id, used for ordering diagnostics and errors. */
  readonly id: string;
  /** Declared dependencies, resolved before `start`/`run`. */
  readonly dependencies: ServiceMap;
  /**
   * Brings the service to readiness. Awaited during activation, so a failure
   * fails activation and already-started services stop in reverse order. A
   * stop requested while services are starting ends activation the same way:
   * no further service starts.
   */
  readonly start?: (
    context: HostedServiceContext,
    injected: Readonly<Record<string, unknown>>
  ) => void | Promise<void>;
  /**
   * Releases the service's own work in reverse start order. It receives the
   * exact dependencies used by `start`/`run`; those dependencies remain owned
   * and later disposed by the container.
   */
  readonly stop?: (
    context: HostedServiceStopContext,
    injected: Readonly<Record<string, unknown>>
  ) => void | Promise<void>;
  /**
   * Background loop, started but not awaited during activation. The Host tracks
   * the returned promise and drains it on stop. A rejection is logged and
   * diagnosed rather than changing a running Application's state.
   */
  readonly run?: (
    context: HostedServiceContext,
    injected: Readonly<Record<string, unknown>>
  ) => void | Promise<void>;
  /** Module that registered this definition. */
  readonly moduleId: string;
}

/**
 * Resolves after `milliseconds`, or as soon as `signal` aborts.
 *
 * `Infinity` waits for the signal alone, which is how a loop sleeps until the
 * application stops. Always detaches its abort listener, so a long-lived
 * application signal does not accumulate one listener per loop iteration.
 *
 * @example
 * ```ts
 * while (!signal.aborted) {
 *   await indexer.update(signal);
 *   await delayWithSignal(30_000, signal);
 * }
 * ```
 */
export function delayWithSignal(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const onAbort = (): void => {
      timer.cancel();
      resolve();
    };
    const timer = startTimer(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
