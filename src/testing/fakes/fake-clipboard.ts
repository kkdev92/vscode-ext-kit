/**
 * In-memory clipboard for tests.
 *
 * It holds one string and records what was written to it. It models no other
 * clipboard format, no other application changing the clipboard between two
 * calls unless the test does so with `_set`, and none of a browser's
 * permission rules.
 */
import type { ClipboardCapability } from '../../foundation/platform/ports.js';

/** A clipboard a test arranges and inspects. */
export interface FakeClipboard extends ClipboardCapability {
  /** Every text written through `writeText`, in order. */
  readonly writes: readonly string[];
  /**
   * Puts `text` on the clipboard the way another application would: the next
   * read returns it, and it is not recorded in `writes`.
   */
  _set(text: string): void;
  /**
   * Makes the next read or write reject, for the path where the platform fails
   * one. Each call queues one failure, so calling it three times fails the
   * next three reads or writes. A failed write changes nothing.
   */
  _failNext(error: Error): void;
}

/**
 * Creates a fake clipboard capability.
 *
 * @param text - What the clipboard holds to begin with. Empty by default.
 *
 * @example
 * ```ts
 * const clipboard = createFakeClipboard('copied elsewhere');
 * await clipboard.writeText('copied here');
 *
 * clipboard.writes; // ['copied here']
 * await clipboard.readText(); // 'copied here'
 * ```
 */
export function createFakeClipboard(text = ''): FakeClipboard {
  let current = text;
  const writes: string[] = [];
  const failures: Error[] = [];

  return {
    writes,

    _set(next: string): void {
      current = next;
    },

    _failNext(error: Error): void {
      failures.push(error);
    },

    readText(): Promise<string> {
      const failure = failures.shift();
      return failure === undefined ? Promise.resolve(current) : Promise.reject(failure);
    },

    writeText(next: string): Promise<void> {
      const failure = failures.shift();
      if (failure !== undefined) {
        return Promise.reject(failure);
      }
      current = next;
      writes.push(next);
      return Promise.resolve();
    },
  };
}
