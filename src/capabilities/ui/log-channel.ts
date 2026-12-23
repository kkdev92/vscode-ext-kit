import type { LogChannelCapability, ViewShowOptions } from '../../foundation/platform/ports.js';
import { serviceToken } from '../../foundation/services/token.js';
import type { ServiceToken } from '../../foundation/services/token.js';

/**
 * The extension's log in the Output panel, as something to open.
 *
 * What `context.logger` and the `Log` service write goes to one channel, which
 * has the application's name. This opens that channel, for a command that shows
 * the log or a message that offers it. Writing to the log is not here.
 *
 * @example
 * ```ts
 * module.commands.handle(ShowLog, {
 *   inject: { channel: LogChannel },
 *   execute: (_context, _args, { channel }) => {
 *     channel.show();
 *   },
 * });
 * ```
 */
export interface LogChannelService {
  /**
   * Opens the Output panel on the extension's log.
   *
   * The panel takes the focus unless `preserveFocus` leaves it where it is.
   */
  show(options?: ViewShowOptions): void;
}

/**
 * Injects the application's {@link LogChannelService}.
 *
 * @group Injection tokens
 */
export const LogChannel: ServiceToken<LogChannelService> =
  serviceToken<LogChannelService>('framework.logChannel');

/**
 * Builds the log channel service over a capability.
 *
 * @example
 * ```ts
 * const channel = createLogChannelService(capability);
 * channel.show({ preserveFocus: true });
 * ```
 */
export function createLogChannelService(capability: LogChannelCapability): LogChannelService {
  return {
    show: (options) => {
      capability.show(options);
    },
  };
}
