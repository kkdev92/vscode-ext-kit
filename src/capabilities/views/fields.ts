/**
 * What a declared view was told to say about itself, kept while there is no
 * native view to say it. A tree view has none until its module has bound, and a
 * webview view none until the user has opened it.
 */
import type { ViewFields } from '../../foundation/platform/ports.js';

/**
 * Adds what a view is told now to what it was told before. A field given as
 * `undefined` says "leave this as it is", so it does not undo an earlier one.
 */
export function withFields<T extends ViewFields>(told: T, fields: T): T {
  const given = Object.entries(fields).filter(([, value]) => value !== undefined);
  return { ...told, ...Object.fromEntries(given) };
}
