import { describe, expect, it, vi } from 'vitest';

/**
 * A stand-in for `vscode.env.clipboard`.
 *
 * No lane drives the real clipboard: writing to it would overwrite the
 * clipboard of whoever ran the suite. The adapter adds nothing but forwarding,
 * so that is what is pinned here: text goes through unchanged in both
 * directions, the thenable VS Code returns becomes a promise, and a rejection
 * comes back as the rejection it was.
 */
const vscodeMock = vi.hoisted(() => {
  const state = {
    text: 'on the clipboard',
    failure: undefined as Error | undefined,
    writes: [] as string[],
  };
  /** A bare thenable, which is all `vscode.d.ts` promises. */
  const settle = <T>(value: () => T): { then: Promise<T>['then'] } => ({
    then: (onFulfilled, onRejected) =>
      (state.failure === undefined
        ? Promise.resolve().then(value)
        : Promise.reject(state.failure)
      ).then(onFulfilled, onRejected),
  });
  return {
    state,
    module: {
      env: {
        clipboard: {
          readText: () => settle(() => state.text),
          writeText: (value: string) =>
            settle((): void => {
              state.writes.push(value);
              state.text = value;
            }),
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeClipboardCapability } =
  await import('../../../src/vscode/capabilities/clipboard.js');

describe('the VS Code clipboard adapter', () => {
  it('reads the text VS Code has when asked, as a promise', async () => {
    const clipboard = createVSCodeClipboardCapability();

    const first = clipboard.readText();
    expect(first).toBeInstanceOf(Promise);
    await expect(first).resolves.toBe('on the clipboard');

    vscodeMock.state.text = 'changed by another application';
    await expect(clipboard.readText()).resolves.toBe('changed by another application');
  });

  it('writes the text it was given, unchanged', async () => {
    const clipboard = createVSCodeClipboardCapability();
    const text = 'line one\r\nline two\n\ttabbed — 日本語 🙂';

    const written = clipboard.writeText(text);
    expect(written).toBeInstanceOf(Promise);
    await expect(written).resolves.toBeUndefined();

    expect(vscodeMock.state.writes).toEqual([text]);
  });

  it('passes a rejection on as it was', async () => {
    const clipboard = createVSCodeClipboardCapability();
    const busy = new Error('clipboard is busy');
    vscodeMock.state.failure = busy;

    await expect(clipboard.readText()).rejects.toBe(busy);
    await expect(clipboard.writeText('lost')).rejects.toBe(busy);

    vscodeMock.state.failure = undefined;
  });
});
