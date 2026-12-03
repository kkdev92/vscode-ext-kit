import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node globals the repo's tsconfig deliberately omits, declared locally.
declare const process: {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
};

/**
 * A stand-in for `vscode.commands` that treats a text editor command the way
 * VS Code does: the callback runs inside `TextEditor.edit`, and whatever it
 * returns is thrown away.
 *
 * The port contract shared with the fake lives in
 * tests/foundation/commands/command-capability.contract.test.ts. This suite
 * covers what only the real adapter has to get right, because only the real
 * platform discards the handler's promise.
 */
const vscodeMock = vi.hoisted(() => {
  const textEditorCallbacks = new Map<
    string,
    (editor: unknown, edit: unknown, ...args: unknown[]) => void
  >();

  const stubTextEditor = (): unknown => ({
    document: {
      uri: { scheme: 'file', fsPath: '/work/a.ts', toString: () => 'file:///work/a.ts' },
      languageId: 'typescript',
      lineCount: 1,
      getText: () => 'const a = 1;',
    },
    selections: [],
  });

  return {
    /** Invokes a registered text editor command and discards its return value. */
    run(id: string, ...args: unknown[]): void {
      const callback = textEditorCallbacks.get(id);
      if (callback === undefined) {
        throw new Error(`command '${id}' not found`);
      }
      callback(stubTextEditor(), { kind: 'stub-edit' }, ...args);
    },
    returned(id: string, ...args: unknown[]): unknown {
      const callback = textEditorCallbacks.get(id) as
        ((editor: unknown, edit: unknown, ...args: unknown[]) => unknown) | undefined;
      if (callback === undefined) {
        throw new Error(`command '${id}' not found`);
      }
      return callback(stubTextEditor(), { kind: 'stub-edit' }, ...args);
    },
    module: {
      commands: {
        registerTextEditorCommand(
          id: string,
          callback: (editor: unknown, edit: unknown, ...args: unknown[]) => void
        ) {
          textEditorCallbacks.set(id, callback);
          return {
            dispose(): void {
              textEditorCallbacks.delete(id);
            },
          };
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeCommandCapability } =
  await import('../../../src/vscode/foundation/commands.js');

/** Lets every pending microtask and the rejection tracker run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe('a text editor command whose handler fails asynchronously', () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };

  beforeEach(() => {
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  it('does not leave an unhandled rejection behind', async () => {
    const capability = createVSCodeCommandCapability();
    capability.registerTextEditor('test.failing', () => Promise.reject(new Error('boom')));

    vscodeMock.run('test.failing');
    await settle();
    await settle();

    expect(unhandled).toEqual([]);
  });

  it('still runs the handler with the converted editor and the arguments', async () => {
    const capability = createVSCodeCommandCapability();
    const seen: unknown[] = [];
    capability.registerTextEditor('test.args', (editor, args) => {
      seen.push(editor.languageId, [...args]);
      return Promise.resolve();
    });

    vscodeMock.run('test.args', 1, 'two');
    await settle();

    expect(seen).toEqual(['typescript', [1, 'two']]);
  });

  it('lets a synchronous failure reach the platform, which reports it', () => {
    const capability = createVSCodeCommandCapability();
    capability.registerTextEditor('test.throws', () => {
      throw new Error('invalid arguments');
    });

    expect(() => {
      vscodeMock.run('test.throws');
    }).toThrow('invalid arguments');
  });

  it('returns nothing to the platform, which would discard it anyway', () => {
    const capability = createVSCodeCommandCapability();
    capability.registerTextEditor('test.result', () => Promise.resolve('value'));

    expect(vscodeMock.returned('test.result')).toBeUndefined();
  });
});
