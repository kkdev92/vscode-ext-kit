/**
 * Publish the shared promise before invoking any hook. Starting the hook
 * synchronously matters: stop must close ingress before returning.
 */
export function onceAsync<T>(
  work: () => Promise<T>,
  publish: (pending: Promise<T>) => void
): Promise<T> {
  let settle!: (result: Promise<T>) => void;
  const pending = new Promise<T>((resolve) => {
    settle = resolve;
  });
  publish(pending);
  // The async wrapper turns a synchronous throw into the shared rejection.
  const invoke = async (): Promise<T> => work();
  settle(invoke());
  return pending;
}
