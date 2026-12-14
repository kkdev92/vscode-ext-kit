import { expect, it } from 'vitest';
import { createApplicationHost } from '../../../src/foundation/hosting/application-host.js';
import { createResourceScope } from '../../../src/foundation/resources/resource-scope.js';
import { createServiceContainer } from '../../../src/foundation/services/container.js';
import { ServiceLifetime } from '../../../src/foundation/services/descriptors.js';
import { serviceToken } from '../../../src/foundation/services/token.js';

it('ordinary repeated stop', async () => {
  let stops = 0;
  const host = createApplicationHost({
    name: 'A',
    stop() {
      stops++;
    },
  });
  await host.start();
  const initial = host.stop('manual');
  const nested = host.stop('manual');
  await Promise.all([initial, nested]);
  expect(nested).toBe(initial);
  expect(stops).toBe(1);
});
it('synchronous re-entry of stop', async () => {
  let stops = 0;
  let nested: Promise<void> | undefined;
  const host = createApplicationHost({
    name: 'A',
    start({ signal }) {
      signal.addEventListener(
        'abort',
        () => {
          nested = host.stop('manual');
        },
        { once: true }
      );
    },
    stop() {
      stops++;
    },
  });
  await host.start();
  const initial = host.stop('manual');
  await Promise.all([initial, nested]);
  expect(nested).toBe(initial);
  expect(stops).toBe(1);
});
it('synchronous re-entry of start', async () => {
  let starts = 0;
  let nested: Promise<void> | undefined;
  const host = createApplicationHost({
    name: 'A',
    start() {
      if (++starts === 1) nested = host.start();
    },
  });
  const initial = host.start();
  await Promise.all([initial, nested]);
  await host.stop('manual');
  expect(nested).toBe(initial);
  expect(starts).toBe(1);
});
it('synchronous re-entry of scope disposal', async () => {
  const scope = createResourceScope('A', { signal: new AbortController().signal });
  let calls = 0;
  let nested: Promise<void> | undefined;
  scope.defer(() => {
    if (++calls === 1) nested = scope.dispose();
  });
  const initial = scope.dispose();
  await Promise.all([initial, nested]);
  expect(nested).toBe(initial);
  expect(calls).toBe(1);
});
it('reuses the pending container disposal when a singleton calls back into it', async () => {
  const resources = createResourceScope('test', { signal: new AbortController().signal });
  const token = serviceToken<{ dispose(): void }>('sample');
  let calls = 0;
  let nested: Promise<void> | undefined;
  const container = createServiceContainer({
    resources,
    descriptors: [
      {
        token,
        lifetime: ServiceLifetime.Singleton,
        dependencies: {},
        moduleId: 'sample',
        create: () => ({
          dispose() {
            if (++calls === 1) nested = container.dispose();
          },
        }),
      },
    ],
  });
  container.get(token);
  const initial = container.dispose();
  await Promise.all([initial, nested]);
  expect(nested).toBe(initial);
  expect(calls).toBe(1);
});
