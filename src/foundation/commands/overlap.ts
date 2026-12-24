import { onceAsync } from '../internal/single-flight.js';
import { CancellationReason, OperationCancelledError } from '../operations/cancellation.js';

/**
 * What a command does when it is called while an earlier call of it is still
 * running, which a key pressed twice is enough for. Without one of these, the two
 * run side by side.
 *
 * - `'join'` starts nothing. The call gets what the run there is comes to. Only a
 *   command without arguments can have it, since other arguments are other work.
 * - `'restart'` cancels the run there is, through its `context.signal`, and starts
 *   the call once that has ended. A handler that does not look at its signal is
 *   waited for. Both calls get what the new run comes to.
 * - `'queue'` starts the call when those before it have ended.
 *
 * So every call ends with the result or the failure of a run. None ends with an
 * error only because there was another one, which VS Code would show to the user as
 * a command that failed. A call that waits when the application stops is the
 * exception: it is cancelled.
 *
 * A handler must not wait for a call of its own command. With each of these it
 * would wait for itself.
 *
 * @example
 * ```ts
 * module.commands.handle(Sync, {
 *   whileRunning: 'join',
 *   execute: (context) => sync(context.signal),
 * });
 * ```
 */
export type WhileRunning<TArgs extends readonly unknown[] = readonly []> =
  'restart' | 'queue' | (TArgs extends readonly [] ? 'join' : never);

/** Starts one call. The signal is for cancelling that call alone. */
type StartCall = (signal?: AbortSignal) => Promise<unknown>;

/** Decides when a call of one command starts, and what its caller gets. */
type CallGate = (start: StartCall) => Promise<unknown>;

interface GateOptions {
  /** Aborted once the application stops. A call that waits does not start then. */
  readonly applicationSignal: AbortSignal;
  /** Told of each call that finds an earlier one running. */
  readonly onOverlap: () => void;
}

/** Waits for a run to end, however it does. */
const ended = (run: Promise<unknown>): Promise<void> =>
  run.then(
    () => undefined,
    () => undefined
  );

function join({ onOverlap }: GateOptions): CallGate {
  let running: Promise<unknown> | undefined;
  return (start) => {
    if (running !== undefined) {
      onOverlap();
      return running;
    }
    return onceAsync(start, (pending) => {
      running = pending;
      void ended(pending).then(() => {
        running = undefined;
      });
    });
  };
}

function queue({ applicationSignal, onOverlap }: GateOptions): CallGate {
  let last: Promise<unknown> | undefined;
  return (start) => {
    const before = last;
    const inTurn = async (): Promise<unknown> => {
      if (before !== undefined) {
        onOverlap();
        await ended(before);
        applicationSignal.throwIfAborted();
      }
      return start();
    };
    return onceAsync(inTurn, (pending) => {
      last = pending;
      void ended(pending).then(() => {
        if (last === pending) {
          last = undefined;
        }
      });
    });
  };
}

function restart({ applicationSignal, onOverlap }: GateOptions): CallGate {
  /** What every call gets, from the first until a run ends that none replaced. */
  let outcome: Promise<unknown> | undefined;
  /** Cancels the run there is. */
  let controller = new AbortController();
  /** The call that replaces it. */
  let next: StartCall | undefined;

  const untilNotReplaced = async (first: StartCall): Promise<unknown> => {
    let start = first;
    for (;;) {
      controller = new AbortController();
      const run = start(controller.signal);
      await ended(run);
      if (next === undefined) {
        outcome = undefined;
        return run;
      }
      applicationSignal.throwIfAborted();
      start = next;
      next = undefined;
    }
  };

  return (start) => {
    if (outcome !== undefined) {
      onOverlap();
      next = start;
      controller.abort(new OperationCancelledError(CancellationReason.Superseded));
      return outcome;
    }
    return onceAsync(
      () => untilNotReplaced(start),
      (pending) => {
        outcome = pending;
      }
    );
  };
}

const GATES: Readonly<Record<WhileRunning, (options: GateOptions) => CallGate>> = {
  join,
  restart,
  queue,
};

/** Whether a value names a rule. The types say so, and plain JavaScript does not. */
export function isWhileRunning(value: unknown): value is WhileRunning {
  return typeof value === 'string' && Object.hasOwn(GATES, value);
}

/**
 * Creates the gate that the calls of one command go through in one application.
 * The application's own, because two that run one plan share its definitions.
 */
export function createCallGate(
  whileRunning: WhileRunning | undefined,
  options: GateOptions
): CallGate {
  return whileRunning === undefined ? (start) => start() : GATES[whileRunning](options);
}
