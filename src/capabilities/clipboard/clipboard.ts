import type { ClipboardCapability } from '../../foundation/platform/ports.js';
import { serviceToken } from '../../foundation/services/token.js';
import type { ServiceToken } from '../../foundation/services/token.js';

/**
 * The system clipboard, as text.
 *
 * Its shape is the clipboard capability's, so `createFakeClipboard` from
 * `@kkdev92/vscode-ext-kit/testing` stands in for it in a unit test, and the
 * test host's `clipboard` shows what an application wrote.
 *
 * @example
 * ```ts
 * module.commands.handle(CopyPath, {
 *   inject: { clipboard: Clipboard },
 *   execute: async (context, [target], { clipboard }) => {
 *     await clipboard.writeText(target.fsPath);
 *     context.status.flash('$(clippy) Copied');
 *   },
 * });
 * ```
 */
export interface ClipboardService {
  /**
   * Reads the clipboard's contents as text.
   *
   * A rejection from VS Code is passed on. In a browser, VS Code answers an
   * empty string when the page may not read the clipboard, so an empty result
   * there does not always mean nothing was copied.
   */
  readText(): Promise<string>;

  /**
   * Replaces the clipboard's contents with `text`.
   *
   * A rejection from VS Code is passed on.
   */
  writeText(text: string): Promise<void>;
}

/**
 * Injects the application's {@link ClipboardService}.
 *
 * @group Injection tokens
 */
export const Clipboard: ServiceToken<ClipboardService> =
  serviceToken<ClipboardService>('framework.clipboard');

/**
 * Builds the clipboard service over a capability.
 *
 * It keeps nothing between calls: each one reads or writes the clipboard as it
 * is at that moment, which another application may have changed since.
 *
 * @example
 * ```ts
 * const clipboard = createClipboardService(capability);
 * await clipboard.writeText('copied');
 * ```
 */
export function createClipboardService(capability: ClipboardCapability): ClipboardService {
  return {
    readText: () => capability.readText(),
    writeText: (text) => capability.writeText(text),
  };
}
