import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Where the adapter sends progress. VS Code takes a number for a part of the
 * window and an object for a view, and reports a place it does not know only in
 * its own log while the task runs on, so a wrong one shows nothing at all.
 */
const withProgress = vi.hoisted(() => vi.fn());

vi.mock('vscode', () => ({
  window: { withProgress },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
}));

const { createVSCodeProgressCapability } =
  await import('../../../src/vscode/capabilities/progress.js');

const reporter = { report: () => undefined };
const token = { isCancellationRequested: false, onCancellationRequested: () => undefined };

beforeEach(() => {
  withProgress.mockReset();
  withProgress.mockImplementation((_options, task: (...args: unknown[]) => unknown) =>
    task(reporter, token)
  );
});

describe('the VS Code progress adapter', () => {
  it('names a part of the window by the number VS Code has for it', async () => {
    const progress = createVSCodeProgressCapability();
    for (const location of ['notification', 'window', 'source-control'] as const) {
      await progress.run({ title: 'Loading', location, cancellable: false }, () =>
        Promise.resolve()
      );
    }

    expect(withProgress.mock.calls.map(([options]) => options as unknown)).toEqual([
      { title: 'Loading', location: 15, cancellable: false },
      { title: 'Loading', location: 10, cancellable: false },
      { title: 'Loading', location: 1, cancellable: false },
    ]);
  });

  it('names a view by its id', async () => {
    const progress = createVSCodeProgressCapability();
    await progress.run(
      { title: 'Loading', location: { viewId: 'notes.list' }, cancellable: false },
      () => Promise.resolve()
    );

    expect(withProgress).toHaveBeenCalledWith(
      { title: 'Loading', location: { viewId: 'notes.list' }, cancellable: false },
      expect.any(Function)
    );
  });

  it('hands the task what VS Code hands out, and answers with its result', async () => {
    const task = vi.fn(() => Promise.resolve('done'));

    await expect(
      createVSCodeProgressCapability().run(
        { title: 'Loading', location: 'notification', cancellable: true },
        task
      )
    ).resolves.toBe('done');
    expect(task).toHaveBeenCalledWith(reporter, token);
  });
});
