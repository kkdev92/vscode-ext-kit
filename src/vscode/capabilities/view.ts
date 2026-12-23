/**
 * What the platform does the same way for every contributed view, tree or
 * webview.
 */
import * as vscode from 'vscode';

import type { ViewShowOptions } from '../../foundation/platform/ports.js';

/**
 * Opens a view contributed in `package.json`.
 *
 * Through the command the platform registers for each contributed view. A tree
 * view has no other way to be opened without naming a row, and neither has a
 * webview view the user has not opened yet: its object does not exist until
 * then.
 */
export async function openView(viewId: string, options: ViewShowOptions = {}): Promise<void> {
  await vscode.commands.executeCommand(`${viewId}.focus`, {
    preserveFocus: options.preserveFocus ?? false,
  });
}
