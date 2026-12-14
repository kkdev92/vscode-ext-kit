/**
 * Publish the shared promise before invoking any hook. Starting the hook
 * synchronously matters: stop must close ingress before returning.
 */
export function onceAsync(
  work: () => Promise<void>,
  publish: (pending: Promise<void>) => void
): Promise<void> {
  let settle!: (result: Promise<void>) => void;
  const pending = new Promise<void>((resolve) => {
    settle = resolve;
  });
  publish(pending);
  // The async wrapper turns a synchronous throw into the shared rejection.
  const invoke = async (): Promise<void> => work();
  settle(invoke());
  return pending;
}
