/**
 * Status-bar adapter. It maps stable framework values to VS Code theme values
 * and keeps the native mutable item behind a patch/show/hide/dispose handle.
 */
import * as vscode from 'vscode';

import type {
  StatusBarCapability,
  StatusBarItemFields,
  StatusBarItemHandle,
} from '../../foundation/platform/ports.js';
import { toNativeTooltip } from './markdown.js';

function applyFields(item: vscode.StatusBarItem, fields: StatusBarItemFields): void {
  // Patch semantics: an omitted field retains its native value, so none of
  // these guards may become an unconditional assignment. `null` is the port's
  // way to take a field away, and `undefined` is VS Code's.
  if (fields.text !== undefined) {
    item.text = fields.text;
  }
  if (fields.name !== undefined) {
    item.name = fields.name ?? undefined;
  }
  if (fields.tooltip !== undefined) {
    // A real MarkdownString reaches VS Code untouched. The port's plain
    // `{ value }` form is rebuilt as one, because VS Code shows an empty
    // tooltip for any other object.
    item.tooltip = fields.tooltip === null ? undefined : toNativeTooltip(fields.tooltip);
  }
  if (fields.command !== undefined) {
    item.command = (fields.command ?? undefined) as string | vscode.Command | undefined;
  }
  if (fields.backgroundColor !== undefined) {
    item.backgroundColor =
      fields.backgroundColor === null
        ? undefined
        : new vscode.ThemeColor(`statusBarItem.${fields.backgroundColor}Background`);
  }
  if (fields.accessibilityInformation !== undefined) {
    // Structurally identical; the cast only reconciles exactOptionalPropertyTypes.
    item.accessibilityInformation = (fields.accessibilityInformation ?? undefined) as
      vscode.AccessibilityInformation | undefined;
  }
}

/**
 * The real status bar capability, backed by `vscode.window.createStatusBarItem`.
 * The application scope owns the returned handle, so a module should never add
 * the native item to `ExtensionContext.subscriptions` itself.
 */
export function createVSCodeStatusBarCapability(): StatusBarCapability {
  return {
    createItem(
      id: string,
      alignment: 'left' | 'right',
      priority: number | undefined
    ): StatusBarItemHandle {
      const item = vscode.window.createStatusBarItem(
        id,
        alignment === 'left' ? vscode.StatusBarAlignment.Left : vscode.StatusBarAlignment.Right,
        priority
      );
      return {
        patch: (fields) => {
          applyFields(item, fields);
        },
        show: () => {
          item.show();
        },
        hide: () => {
          item.hide();
        },
        dispose: () => {
          item.dispose();
        },
      };
    },
  };
}
