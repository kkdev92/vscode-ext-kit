/**
 * TestHost integration suite for `context.resources` of a hosted service: what
 * the service opened is released with the service, however it ends. The order in
 * which services start and stop belongs in `application.test.ts`, and the scope
 * itself in the resource scope suite.
 */
import { describe, expect, it, vi } from 'vitest';

import { compileApplication } from '../../../src/foundation/application/plan.js';
import type { HostedServiceContext } from '../../../src/foundation/hosted-services/definition.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ModuleBuilder } from '../../../src/foundation/modules/definition.js';
import { createTestHost } from '../../../src/testing/test-host.js';

const planOf = (declare: (module: ModuleBuilder) => void, shutdown?: { timeoutMs: number }) =>
  compileApplication({
    name: 'sample',
    modules: [
      defineModule('services', (module): undefined => {
        declare(module);
        return undefined;
      }),
    ],
    ...(shutdown === undefined ? {} : { shutdown }),
  });

const NO_LEAKS = { registrations: 0, resources: 0, commands: [] };

describe('the resources of a hosted service', () => {
  it('are released after its stop and before an earlier service stops', async () => {
    const timeline: string[] = [];
    const record = (entry: string) => () => void timeline.push(entry);
    const service = (id: string) => ({
      id,
      start: ({ resources }: HostedServiceContext) => {
        resources.defer(record(`${id} opened first`));
        resources.defer(record(`${id} opened second`));
      },
      stop: record(`${id} stop`),
    });
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add(service('first'));
        module.hostedServices.add(service('second'));
      }),
    });

    await host.start();
    expect(timeline).toEqual([]);
    await host.stop();

    expect(timeline).toEqual([
      'second stop',
      'second opened second',
      'second opened first',
      'first stop',
      'first opened second',
      'first opened first',
    ]);
    expect(host.leaks()).toEqual(NO_LEAKS);
  });

  it('are released for a service that has no stop', async () => {
    const dispose = vi.fn();
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add({
          id: 'clock',
          start: ({ resources }) => void resources.own({ dispose }),
        });
      }),
    });

    await host.start();
    expect(dispose).not.toHaveBeenCalled();
    await host.stop();

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('are released when its start throws, once its signal has aborted', async () => {
    const timeline: string[] = [];
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add({
          id: 'earlier',
          stop: () => void timeline.push('earlier stop'),
        });
        module.hostedServices.add({
          id: 'failing',
          start: ({ resources, signal }) => {
            resources.defer(
              () => void timeline.push(`released, aborted: ${String(signal.aborted)}`)
            );
            throw new Error('failed after subscribing');
          },
          stop: () => void timeline.push('failing stop'),
        });
      }),
    });

    await expect(host.start()).rejects.toThrow('failed after subscribing');

    expect(timeline).toEqual(['released, aborted: true', 'earlier stop']);
    expect(host.leaks()).toEqual(NO_LEAKS);
  });

  // The case a listener on the signal misses: the signal aborted while `start`
  // was waiting, so a listener added afterwards is never called.
  it('are released when they were opened after a stop was requested', async () => {
    const dispose = vi.fn();
    let release!: () => void;
    const loaded = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add({
          id: 'slow',
          start: async ({ resources }) => {
            await loaded;
            resources.own({ dispose });
          },
        });
      }),
    });

    const starting = expect(host.start()).rejects.toThrow();
    await Promise.resolve();
    const stopping = host.stop();
    release();
    await starting;
    await stopping;

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(host.leaks()).toEqual(NO_LEAKS);
  });

  it('dispose what is handed over once the service has stopped', async () => {
    const dispose = vi.fn();
    let kept: HostedServiceContext | undefined;
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add({
          id: 'late',
          start: (context) => {
            kept = context;
          },
        });
      }),
    });
    await host.start();
    await host.stop();

    kept?.resources.own({ dispose });

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('stay open for a background loop until it has ended', async () => {
    const timeline: string[] = [];
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.background({
          id: 'loop',
          run: async ({ delay, resources, signal }) => {
            resources.defer(() => void timeline.push('released'));
            await delay(Infinity);
            // The loop still has to put away what it was working on.
            await new Promise((resolve) => setTimeout(resolve, 5));
            timeline.push(`loop ended, aborted: ${String(signal.aborted)}`);
          },
        });
      }),
    });

    await host.start();
    await host.stop();

    expect(timeline).toEqual(['loop ended, aborted: true', 'released']);
    expect(host.leaks()).toEqual(NO_LEAKS);
  });

  it('of a background loop are released last, once the services have stopped', async () => {
    const timeline: string[] = [];
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add({
          id: 'connection',
          start: ({ resources }) => {
            resources.defer(() => void timeline.push('connection released'));
          },
          stop: () => void timeline.push('connection stopped'),
        });
        module.hostedServices.background({
          id: 'loop',
          run: async ({ delay, resources }) => {
            resources.defer(() => void timeline.push('loop released'));
            await delay(Infinity);
          },
        });
      }),
    });

    await host.start();
    await host.stop();

    expect(timeline).toEqual(['connection stopped', 'connection released', 'loop released']);
    expect(host.leaks()).toEqual(NO_LEAKS);
  });

  // Work too slow for activation to wait for, which subscribes once it is done.
  // Released when the task returns, the subscription would be gone at once.
  it('are kept until the application stops when a background task returns early', async () => {
    const dispose = vi.fn();
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.background({
          id: 'index',
          run: async ({ resources }) => {
            await Promise.resolve();
            resources.own({ dispose });
          },
        });
      }),
    });

    await host.start();
    await vi.waitFor(() => {
      expect(host.inspect().backgroundTasks).toBe(0);
    });
    expect(dispose).not.toHaveBeenCalled();
    await host.stop();

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('report a cleanup that fails, and keep the other services stopping', async () => {
    const stopped = vi.fn();
    const failure = new Error('would not close');
    const host = createTestHost({
      plan: planOf((module) => {
        module.hostedServices.add({ id: 'earlier', stop: stopped });
        module.hostedServices.add({
          id: 'stuck',
          start: ({ resources }) => {
            resources.defer(() => {
              throw failure;
            });
          },
        });
      }),
    });

    await host.start();
    await host.stop();

    expect(stopped).toHaveBeenCalledTimes(1);
    expect(host.diagnostics).toContainEqual({
      event: 'hostedService.failed',
      details: { id: 'stuck', error: expect.objectContaining({ errors: [failure] }) as unknown },
    });
    expect(host.logs.entries).toContainEqual(
      expect.objectContaining({ level: 'error', message: 'hosted service cleanup failed' })
    );
  });

  it('are named when they hold up the shutdown', async () => {
    vi.useFakeTimers();
    try {
      const host = createTestHost({
        plan: planOf(
          (module) => {
            module.hostedServices.add({
              id: 'stuck',
              start: ({ resources }) => {
                resources.deferAsync(() => new Promise<void>(() => undefined));
              },
            });
          },
          { timeoutMs: 200 }
        ),
      });
      await host.start();

      const stopping = host.stop();
      await vi.advanceTimersByTimeAsync(250);
      await stopping;

      expect(host.diagnostics).toContainEqual({
        event: 'application.shutdownTimeout',
        details: expect.objectContaining({
          phase: 'stop-hook',
          hostedServices: { started: [], stopping: 'stuck' },
          resources: expect.objectContaining({
            children: expect.arrayContaining([
              { name: 'sample#resources/hostedService:stuck', size: 1, children: [] },
            ]) as unknown,
          }) as unknown,
        }) as unknown,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
