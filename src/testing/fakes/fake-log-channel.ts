/**
 * A log channel that records each time it was opened.
 *
 * It holds no lines: what an application wrote is in the recording log sink,
 * which is the test host's `logs`. No panel is modelled either, so nothing here
 * says whether a user has closed it again.
 */
import type { LogChannelCapability, ViewShowOptions } from '../../foundation/platform/ports.js';

/** A log channel a test inspects. */
export interface FakeLogChannel extends LogChannelCapability {
  /** The options of every `show`, in order. */
  readonly shown: readonly ViewShowOptions[];
}

/**
 * Creates a fake log channel.
 *
 * @example
 * ```ts
 * const channel = createFakeLogChannel();
 * channel.show({ preserveFocus: true });
 *
 * channel.shown; // [{ preserveFocus: true }]
 * ```
 */
export function createFakeLogChannel(): FakeLogChannel {
  const shown: ViewShowOptions[] = [];

  return {
    shown,

    show(options: ViewShowOptions = {}): void {
      shown.push(options);
    },
  };
}
