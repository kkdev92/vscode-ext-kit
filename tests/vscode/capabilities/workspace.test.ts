import { describe, expect, it, vi } from 'vitest';

/**
 * A stand-in for the corners of `vscode.workspace` that no lane reaches.
 *
 * Only the adapter's forwarding is exercised here. What VS Code answers about
 * folders and trust is checked against VS Code itself in the Extension Host
 * lane, but that lane cannot grant trust to a running window, so the event's
 * wiring is pinned here: the listener is reached, and disposing the
 * subscription disposes VS Code's. Its windows are editor windows of the oldest
 * and the newest version, so what the versions between them answer about the
 * Agents window is pinned here too.
 */
const vscodeMock = vi.hoisted(() => {
  const state = {
    trusted: false,
    disposed: 0,
    agentManaged: (): boolean | undefined => undefined,
  };
  const listeners = new Set<() => void>();
  return {
    state,
    grant(): void {
      state.trusted = true;
      for (const listener of [...listeners]) {
        listener();
      }
    },
    module: {
      workspace: {
        get isTrusted(): boolean {
          return state.trusted;
        },
        get isAgentManaged(): boolean | undefined {
          return state.agentManaged();
        },
        onDidGrantWorkspaceTrust(listener: () => void): { dispose(): void } {
          listeners.add(listener);
          return {
            dispose: () => {
              state.disposed += 1;
              listeners.delete(listener);
            },
          };
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeWorkspaceCapability } =
  await import('../../../src/vscode/capabilities/workspace.js');

describe('the VS Code workspace adapter, on trust', () => {
  it('reads trust from VS Code on every call', () => {
    const workspace = createVSCodeWorkspaceCapability();

    expect(workspace.isTrusted()).toBe(false);
    vscodeMock.state.trusted = true;
    expect(workspace.isTrusted()).toBe(true);
    vscodeMock.state.trusted = false;
  });

  it('calls the listener when VS Code grants trust, until the subscription is disposed', () => {
    const workspace = createVSCodeWorkspaceCapability();
    const seen: boolean[] = [];
    const subscription = workspace.onDidGrantTrust(() => seen.push(workspace.isTrusted()));

    vscodeMock.grant();
    subscription.dispose();
    vscodeMock.grant();

    expect(seen).toEqual([true]);
    expect(vscodeMock.state.disposed).toBe(1);
  });
});

describe('the VS Code workspace adapter, on the Agents window', () => {
  it.each<readonly [string, () => boolean | undefined, boolean]>([
    ['says that it is one', () => true, true],
    ['says that it is not', () => false, false],
    ['has no such property, as up to 1.148', () => undefined, false],
    [
      'throws, as 1.149 does for an extension that did not ask for the proposal',
      () => {
        throw new Error(
          "Extension 'sample.sample' CANNOT use API proposal: agentSessionsWorkspace."
        );
      },
      false,
    ],
  ])('answers for a VS Code that %s', (_name, says, answer) => {
    const workspace = createVSCodeWorkspaceCapability();
    vscodeMock.state.agentManaged = says;

    expect(workspace.isAgentManaged()).toBe(answer);
  });
});
