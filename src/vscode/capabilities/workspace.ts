import * as vscode from 'vscode';

import type { WorkspaceCapability } from '../../foundation/platform/ports.js';

/**
 * Whether this is the Agents window, from every VS Code that is supported.
 *
 * The property is API since 1.150, so the types of the oldest version do not
 * have it. In 1.149 it was a proposal under the same name, and reading it throws
 * for an extension that did not ask for that proposal.
 */
function isAgentManaged(): boolean {
  try {
    return (vscode.workspace as { readonly isAgentManaged?: boolean }).isAgentManaged === true;
  } catch {
    return false;
  }
}

/**
 * The workspace folders and trust, straight from `vscode.workspace`.
 *
 * Nothing is converted. A `vscode.WorkspaceFolder` already has the port's
 * shape, and which folder a resource belongs to — nesting, letter case, a
 * remote or virtual file system — is VS Code's to decide, so it is asked rather
 * than re-derived here. Every call reads the workspace as it is now.
 */
export function createVSCodeWorkspaceCapability(): WorkspaceCapability {
  return {
    folders: () => vscode.workspace.workspaceFolders ?? [],
    folderOf: (uri) => vscode.workspace.getWorkspaceFolder(uri as vscode.Uri),
    relativePath: (uri, includeFolderName) =>
      vscode.workspace.asRelativePath(uri as vscode.Uri, includeFolderName),
    onDidChangeFolders: (listener) =>
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        listener();
      }),
    isTrusted: () => vscode.workspace.isTrusted,
    onDidGrantTrust: (listener) =>
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        listener();
      }),
    isAgentManaged,
  };
}
