import type * as vscode from 'vscode';

import type { LogChannelCapability } from '../../foundation/platform/ports.js';

/**
 * Opens the channel the application's log goes to.
 *
 * The channel stays with whoever created it. `defineExtension` disposes it once
 * the application has stopped, and VS Code throws from a call made after that.
 */
export function createVSCodeLogChannelCapability(
  channel: Pick<vscode.LogOutputChannel, 'show'>
): LogChannelCapability {
  return {
    show: ({ preserveFocus } = {}) => {
      channel.show(preserveFocus);
    },
  };
}
