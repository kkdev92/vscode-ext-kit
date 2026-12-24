/**
 * Support for the suites that expect a rejection nobody handles.
 *
 * That is where the framework leaves a failure that has no caller: VS Code
 * writes such a rejection to its log, and a test run fails on it. Vitest listens
 * for them to do so, and a test that expects one takes its place for as long as
 * the work lasts.
 */

// The sliver of Node this needs, declared here for the reason `node-shims.d.ts` gives.
type OnUnhandled = (reason: unknown) => void;
declare const process: {
  on(event: 'unhandledRejection', listener: OnUnhandled): void;
  off(event: 'unhandledRejection', listener: OnUnhandled): void;
  listeners(event: 'unhandledRejection'): OnUnhandled[];
};

/** Taken before a test installs fake timers, which would never fire this one. */
const realSetTimeout = setTimeout;

/** Runs `work` and returns the reasons of the rejections that nobody handled. */
export async function unhandledDuring(work: () => unknown): Promise<unknown[]> {
  const unhandled: unknown[] = [];
  const collect: OnUnhandled = (reason) => {
    unhandled.push(reason);
  };
  const others = process.listeners('unhandledRejection');
  for (const listener of others) {
    process.off('unhandledRejection', listener);
  }
  process.on('unhandledRejection', collect);
  try {
    await work();
    // Node reports them once the microtasks have run.
    await new Promise((resolve) => realSetTimeout(resolve, 0));
  } finally {
    process.off('unhandledRejection', collect);
    for (const listener of others) {
      process.on('unhandledRejection', listener);
    }
  }
  return unhandled;
}
