import { describe, expect, it, vi } from 'vitest';

/**
 * A stand-in for the trust corner of `vscode.workspace`.
 *
 * Only the adapter's forwarding is exercised here. What VS Code answers about
 * folders and trust is checked against VS Code itself in the Extension Host
 * lane, but that lane cannot grant trust to a running window, so the event's
 * wiring is pinned here: the listener is reached, and disposing the
 * subscription disposes VS Code's.
 */
const vscodeMock = vi.hoisted(() => {
  const state = { trusted: false, disposed: 0 };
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
