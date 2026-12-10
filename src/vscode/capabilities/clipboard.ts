import * as vscode from 'vscode';

import type { ClipboardCapability } from '../../foundation/platform/ports.js';

/**
 * The clipboard, straight from `vscode.env.clipboard`.
 *
 * Nothing is kept or converted: each call is forwarded, and what VS Code
 * resolves or rejects with is what the caller gets.
 */
export function createVSCodeClipboardCapability(): ClipboardCapability {
  return {
    readText: async () => vscode.env.clipboard.readText(),
    writeText: async (text) => {
      await vscode.env.clipboard.writeText(text);
    },
  };
}
