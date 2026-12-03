/**
 * Markdown at the VS Code boundary.
 *
 * The ports describe rendered markdown as plain data (`{ value }`), so code
 * above them never needs the `vscode` module. VS Code, however, renders a
 * tooltip as markdown only when it is handed its own `MarkdownString`: a tree
 * item given a string shows the markup characters as written, and a status bar
 * item given any other object shows an empty tooltip. The plain form is
 * therefore rebuilt as the platform class here, once, for every adapter that
 * accepts a tooltip.
 */
import * as vscode from 'vscode';

import type { TooltipLike } from '../../foundation/platform/ports.js';

/**
 * Converts a port tooltip into the value VS Code renders.
 *
 * A string stays plain text. A `vscode.MarkdownString` goes through untouched:
 * it carries trust, theme-icon and base-URI settings the port does not model,
 * and rebuilding it would drop them.
 */
export function toNativeTooltip(tooltip: TooltipLike): string | vscode.MarkdownString {
  if (typeof tooltip === 'string' || tooltip instanceof vscode.MarkdownString) {
    return tooltip;
  }
  return new vscode.MarkdownString(tooltip.value);
}
