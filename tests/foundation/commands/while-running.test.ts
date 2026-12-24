/**
 * What a command does when it is called again while it runs: every call ends with
 * the result or the failure of a run, and which run that is depends on
 * `whileRunning`. Run on a Test Host, since the calls come in through the platform.
 */
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { Notifications } from '../../../src/capabilities/ui/notifications.js';
import type { NotificationService } from '../../../src/capabilities/ui/notifications.js';
import { describePlan } from '../../../src/foundation/application/describe.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import type { ApplicationPlan } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import type { WhileRunning } from '../../../src/foundation/commands/overlap.js';
import { Log } from '../../../src/foundation/logging/token.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import { CancellationReason } from '../../../src/foundation/operations/cancellation.js';
import type { OperationContext } from '../../../src/foundation/operations/context.js';
import { s } from '../../../src/capabilities/core/schema.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import type { TestHost } from '../../../src/testing/test-host.js';

const Plain = defineCommandContract<readonly [], string>({ id: 'sample.plain' });
const Named = defineCommandContract<readonly [name: string], string>(
  { id: 'sample.named' },
  { args: s.tuple([s.string()]) }
);

/** One call of the handler, which goes on until the test ends it. */
interface Run {
  readonly name: string;
  readonly signal: AbortSignal;
  end(result: string): void;
  fail(error: Error): void;
}

let runs: Run[] = [];
const hosts: TestHost[] = [];

afterEach(async () => {
  runs = [];
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
});

/** A handler that records each of its runs and leaves the end of it to the test. */
function recorded(context: OperationContext, name = 'plain'): Promise<string> {
  return new Promise((resolve, reject) => {
    runs.push({ name, signal: context.signal, end: resolve, fail: reject });
  });
}

async function started(plan: ApplicationPlan): Promise<TestHost> {
  const host = createTestHost({ plan });
  hosts.push(host);
  await host.start();
  return host;
}

const planOf = (whileRunning?: 'restart' | 'queue'): ApplicationPlan =>
  compileApplication({
    name: 'sample',
    modules: [
      defineModule('sample', (module): undefined => {
        module.commands.handle(Named, {
          ...(whileRunning === undefined ? {} : { whileRunning }),
          execute: (context, [name]) => recorded(context, name),
        });
        return undefined;
      }),
    ],
  });

const joining = compileApplication({
  name: 'sample',
  modules: [
    defineModule('sample', (module): undefined => {
      module.commands.handle(Plain, {
        whileRunning: 'join',
        execute: (context) => recorded(context),
      });
      return undefined;
    }),
  ],
});

/** Lets whatever is due happen, without waiting for anything that is not. */
const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

const names = (): string[] => runs.map((run) => run.name);
const at = (index: number): Run => {
  const run = runs[index];
  if (run === undefined) {
    throw new Error(`there is no run ${String(index)} yet`);
  }
  return run;
};

describe('without whileRunning', () => {
  it('runs calls side by side', async () => {
    const { application } = await started(planOf());

    const first = application.commands.execute(Named, 'a');
    const second = application.commands.execute(Named, 'b');
    expect(names()).toEqual(['a', 'b']);
    at(1).end('B');
    at(0).end('A');

    await expect(Promise.all([first, second])).resolves.toEqual(['A', 'B']);
  });
});

describe("whileRunning: 'join'", () => {
  it('gives a second call the result of the run there is', async () => {
    const { application } = await started(joining);

    const first = application.commands.execute(Plain);
    const second = application.commands.execute(Plain);
    await turn();
    expect(runs).toHaveLength(1);
    at(0).end('done');
    await expect(Promise.all([first, second])).resolves.toEqual(['done', 'done']);

    // Over, so that the next call is a first one again.
    const third = application.commands.execute(Plain);
    expect(runs).toHaveLength(2);
    at(1).end('again');
    await expect(third).resolves.toBe('again');
  });

  it('gives it the failure as well', async () => {
    const { application } = await started(joining);

    const calls = [application.commands.execute(Plain), application.commands.execute(Plain)];
    at(0).fail(new Error('no disk'));
    await expect(Promise.allSettled(calls)).resolves.toMatchObject([
      { reason: { message: 'no disk' } },
      { reason: { message: 'no disk' } },
    ]);

    const later = application.commands.execute(Plain);
    expect(runs).toHaveLength(2);
    at(1).end('disk');
    await expect(later).resolves.toBe('disk');
  });

  it('is joined from within the run too', async () => {
    const calls: Promise<string>[] = [];
    const plan = compileApplication({
      name: 'sample',
      modules: [
        defineModule('sample', (module): undefined => {
          module.commands.handle(Plain, {
            whileRunning: 'join',
            // It does not wait for itself, which would never end.
            execute: (context) => {
              calls.push(context.commands.invoke(Plain));
              return `run ${String(calls.length)}`;
            },
          });
          return undefined;
        }),
      ],
    });
    const { application } = await started(plan);

    await expect(application.commands.execute(Plain)).resolves.toBe('run 1');
    await expect(Promise.all(calls)).resolves.toEqual(['run 1']);
  });

  it('is not shared by two applications of one plan', async () => {
    const [one, other] = [await started(joining), await started(joining)];

    const calls = [
      one.application.commands.execute(Plain),
      other.application.commands.execute(Plain),
    ];
    expect(runs).toHaveLength(2);
    at(0).end('one');
    at(1).end('other');

    await expect(Promise.all(calls)).resolves.toEqual(['one', 'other']);
  });
});

describe("whileRunning: 'queue'", () => {
  it('runs calls one after another, each with its own arguments and result', async () => {
    const { application } = await started(planOf('queue'));

    const outcomes = Promise.allSettled(
      ['a', 'b', 'c'].map((name) => application.commands.execute(Named, name))
    );
    // With nothing before it, a call starts at once.
    expect(names()).toEqual(['a']);
    at(0).end('A');
    await turn();
    expect(names()).toEqual(['a', 'b']);
    // A failure is that call's own, and what waits behind it still runs.
    at(1).fail(new Error('no b'));
    await turn();
    expect(names()).toEqual(['a', 'b', 'c']);
    at(2).end('C');

    await expect(outcomes).resolves.toMatchObject([
      { value: 'A' },
      { reason: { message: 'no b' } },
      { value: 'C' },
    ]);
    const fourth = application.commands.execute(Named, 'd');
    expect(names()).toEqual(['a', 'b', 'c', 'd']);
    at(3).end('D');
    await expect(fourth).resolves.toBe('D');
  });

  it('has a call wait for the last one there is, and not only for the first', async () => {
    const { application } = await started(planOf('queue'));
    const calls = ['a', 'b'].map((name) => application.commands.execute(Named, name));
    at(0).end('A');
    await turn();
    expect(names()).toEqual(['a', 'b']);

    calls.push(application.commands.execute(Named, 'c'));
    await turn();
    expect(names()).toEqual(['a', 'b']);
    at(1).end('B');
    await turn();
    at(2).end('C');

    await expect(Promise.all(calls)).resolves.toEqual(['A', 'B', 'C']);
  });

  it('starts nothing more once the application stops', async () => {
    const host = await started(planOf('queue'));
    const first = host.application.commands.execute(Named, 'a');
    const second = host.application.commands.execute(Named, 'b');

    await host.stop();
    expect(at(0).signal.aborted).toBe(true);
    at(0).end('A');

    await expect(first).resolves.toBe('A');
    await expect(second).rejects.toMatchObject({
      name: 'OperationCancelledError',
      reason: CancellationReason.ApplicationStopping,
    });
    expect(names()).toEqual(['a']);
  });
});

describe("whileRunning: 'restart'", () => {
  it('cancels the run there is, and starts when that has ended', async () => {
    const { application } = await started(planOf('restart'));

    const first = application.commands.execute(Named, 'a');
    expect(at(0).signal.aborted).toBe(false);
    const second = application.commands.execute(Named, 'b');
    expect(at(0).signal.reason).toMatchObject({ reason: CancellationReason.Superseded });
    await turn();
    expect(names()).toEqual(['a']);
    at(0).fail(at(0).signal.reason as Error);
    await turn();
    expect(names()).toEqual(['a', 'b']);
    expect(at(1).signal.aborted).toBe(false);
    at(1).end('B');

    // Nobody made a mistake, so nobody gets an error. VS Code would show it.
    await expect(Promise.all([first, second])).resolves.toEqual(['B', 'B']);
  });

  it('gives every call what the last one came to', async () => {
    const { application } = await started(planOf('restart'));

    const first = application.commands.execute(Named, 'a');
    const second = application.commands.execute(Named, 'b');
    // It did not look at its signal, and has a result that is out of date.
    at(0).end('A');
    await turn();
    at(1).fail(new Error('no b'));

    await expect(Promise.allSettled([first, second])).resolves.toMatchObject([
      { reason: { message: 'no b' } },
      { reason: { message: 'no b' } },
    ]);
    const third = application.commands.execute(Named, 'c');
    expect(names()).toEqual(['a', 'b', 'c']);
    at(2).end('C');
    await expect(third).resolves.toBe('C');
  });

  it('skips a call that another one replaced before it started', async () => {
    const { application } = await started(planOf('restart'));

    const calls = ['a', 'b', 'c'].map((name) => application.commands.execute(Named, name));
    at(0).end('A');
    await turn();
    expect(names()).toEqual(['a', 'c']);
    at(1).end('C');

    await expect(Promise.all(calls)).resolves.toEqual(['C', 'C', 'C']);
  });

  it('starts nothing more once the application stops', async () => {
    const host = await started(planOf('restart'));
    const calls = ['a', 'b'].map((name) => host.application.commands.execute(Named, name));

    await host.stop();
    at(0).end('A');

    await expect(Promise.allSettled(calls)).resolves.toMatchObject([
      { reason: { reason: CancellationReason.ApplicationStopping } },
      { reason: { reason: CancellationReason.ApplicationStopping } },
    ]);
    expect(names()).toEqual(['a']);
  });

  it('leaves the run there is alone when the arguments of a call are invalid', async () => {
    const { application, commands } = await started(planOf('restart'));
    const first = application.commands.execute(Named, 'a');

    await expect(commands.execute('sample.named', 1)).rejects.toThrow('Invalid arguments');

    expect(at(0).signal.aborted).toBe(false);
    at(0).end('A');
    await expect(first).resolves.toBe('A');
    expect(names()).toEqual(['a']);
  });

  it('takes back what the cancelled run asked', async () => {
    const plan = compileApplication({
      name: 'sample',
      modules: [
        defineModule('sample', (module): undefined => {
          module.commands.handle(Plain, {
            whileRunning: 'restart',
            execute: async (context) => (await context.ask.text({ prompt: 'Name' })) ?? 'nothing',
          });
          return undefined;
        }),
      ],
    });
    const { application, quickInput } = await started(plan);

    const calls = [application.commands.execute(Plain), application.commands.execute(Plain)];
    await vi.waitFor(() => {
      expect(quickInput.inputBoxes).toHaveLength(2);
    });
    expect(quickInput.inputBoxes.map((box) => box.disposed)).toEqual([true, false]);
    quickInput.inputBoxes[1]?._type('login');
    quickInput.inputBoxes[1]?._accept();

    await expect(Promise.all(calls)).resolves.toEqual(['login', 'login']);
  });

  it('leaves the run there is alone when a call has the wrong arguments', async () => {
    const host = await started(planOf('restart'));

    const first = host.application.commands.execute(Named, 'a');
    // As a keybinding would call it, which has no types.
    await expect(host.commands.execute('sample.named', 1)).rejects.toMatchObject({
      code: 'COMMAND_ARGUMENTS_INVALID',
    });
    expect(at(0).signal.aborted).toBe(false);
    at(0).end('A');

    await expect(first).resolves.toBe('A');
  });
});

describe('the log', () => {
  it('says that a call found another one running', async () => {
    const said = async (plan: ApplicationPlan, call: (host: TestHost) => unknown) => {
      const host = await started(plan);
      const calls = [call(host), call(host)];
      await turn();
      runs.forEach((run) => {
        run.end('');
      });
      await turn();
      runs.forEach((run) => {
        run.end('');
      });
      await Promise.all(calls);
      runs = [];
      return host.logs.entries
        .filter((entry) => entry.message === 'command called while it runs')
        .map((entry) => [entry.level, entry.fields?.['commandId'], entry.fields?.['whileRunning']]);
    };
    const named = (host: TestHost): unknown => host.application.commands.execute(Named, 'a');

    expect(await said(joining, (host) => host.application.commands.execute(Plain))).toEqual([
      ['debug', 'sample.plain', 'join'],
    ]);
    expect(await said(planOf('queue'), named)).toEqual([['debug', 'sample.named', 'queue']]);
    expect(await said(planOf('restart'), named)).toEqual([['debug', 'sample.named', 'restart']]);
    expect(await said(planOf(), named)).toEqual([]);
  });
});

describe('the declaration', () => {
  it('lets only a command without arguments join', () => {
    expectTypeOf<WhileRunning<readonly []>>().toEqualTypeOf<'join' | 'restart' | 'queue'>();
    expectTypeOf<WhileRunning<readonly [name: string]>>().toEqualTypeOf<'restart' | 'queue'>();
    expectTypeOf<WhileRunning<readonly [force?: boolean]>>().toEqualTypeOf<'restart' | 'queue'>();

    defineModule('sample', (module): undefined => {
      const execute = (_context: OperationContext, [name]: readonly [string]): string => name;
      // @ts-expect-error -- another name is other work, which joining would leave undone.
      module.commands.handle(Named, { whileRunning: 'join', execute });
      module.commands.handle(Named, { whileRunning: 'queue', execute });
      return undefined;
    });
  });

  it('needs no inject, and still hands over what the module uses', async () => {
    const module = defineModule('sample', { uses: { notify: Notifications } }, (builder) => {
      builder.commands.handle(Plain, {
        whileRunning: 'join',
        execute: (_context, _args, injected) => {
          expectTypeOf(injected.notify).toEqualTypeOf<NotificationService>();
          return Object.keys(injected).join();
        },
      });
      builder.commands.handle(Named, {
        inject: { log: Log },
        whileRunning: 'queue',
        execute: (_context, [name], injected) => [name, ...Object.keys(injected)].join(),
      });
      return undefined;
    });
    const { application } = await started(
      compileApplication({ name: 'sample', modules: [module] })
    );

    await expect(application.commands.execute(Plain)).resolves.toBe('notify');
    await expect(application.commands.execute(Named, 'a')).resolves.toBe('a,notify,log');
  });

  it('turns away a rule it does not know, which JavaScript can write', () => {
    expect(() =>
      defineModule('sample', (module): undefined => {
        module.commands.handle(Plain, { whileRunning: 'drop' as 'join', execute: () => '' });
        return undefined;
      })
    ).toThrow(
      'Command "sample.plain" in module "sample" has "drop" as `whileRunning`, ' +
        'which is none of "join", "restart" and "queue".'
    );
  });

  it('is part of the plan as data', () => {
    expect(describePlan(joining).commands).toMatchObject([
      { id: 'sample.plain', whileRunning: 'join' },
    ]);
    expect(describePlan(planOf()).commands[0]?.whileRunning).toBeUndefined();
  });
});
