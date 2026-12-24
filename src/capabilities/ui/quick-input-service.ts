import type { QuickInputCapability, QuickPickItemLike } from '../../foundation/platform/ports.js';
import { serviceToken } from '../../foundation/services/token.js';
import type { ServiceToken } from '../../foundation/services/token.js';
import { inputText, pickMany, pickOne } from './quick-input.js';
import type { InputTextOptions, PickOptions, PickSeparator } from './quick-input.js';
import { eitherSignal } from './quick-session.js';
import { createWizard, wizardUntil } from './wizard.js';
import type { WizardBuilder } from './wizard.js';

/**
 * Asking the user for something.
 *
 * One service rather than four free functions taking a capability, for the same
 * reason as {@link Localization} and {@link Editors}: every member needs the
 * same platform surface, and threading it through each call is bookkeeping the
 * caller should not be doing.
 *
 * In a handler it is `context.ask`, which closes what it opened when the
 * operation is cancelled or the application stops, and not only when the user
 * presses Escape. Injected, the service belongs to no operation. Each of its calls
 * takes a `signal` for that, a wizard at `run()`.
 *
 * @example
 * ```ts
 * module.commands.handle(Sync, async (context) => {
 *   const items = [
 *     toPickItem('all', { label: 'Everything' }),
 *     toPickItem('changed', { label: 'Changed only' }),
 *   ];
 *   const target = await context.ask.one(items, { title: 'Sync what?' });
 *   if (target === undefined) return false;
 *   return sync(target.value);
 * });
 * ```
 */
export interface QuickInputService {
  /**
   * Shows a quick pick for one choice. Resolves undefined when dismissed.
   *
   * `items` may be a promise, in which case the picker opens immediately with
   * a busy indicator while the list resolves — worth doing when building it
   * means a file scan or an API call.
   *
   * Rows made with `toPickSeparator` group the others. They are never the
   * answer, so its type leaves them out.
   */
  one<T extends QuickPickItemLike>(
    items: readonly T[] | Promise<readonly T[]>,
    options?: PickOptions<T>
  ): Promise<Exclude<T, PickSeparator> | undefined>;

  /** Shows a quick pick for several choices. Resolves undefined when dismissed. */
  many<T extends QuickPickItemLike>(
    items: readonly T[] | Promise<readonly T[]>,
    options?: PickOptions<T>
  ): Promise<Exclude<T, PickSeparator>[] | undefined>;

  /**
   * Shows an input box. Resolves undefined when dismissed/aborted and rejects
   * when validation throws or rejects.
   */
  text(options: InputTextOptions): Promise<string | undefined>;

  /**
   * Starts a multi-step wizard, with a working Back button between steps.
   *
   * @example
   * ```ts
   * const result = await ask
   *   .wizard()
   *   .step('name', inputStep({ prompt: 'Project name' }))
   *   .step('kind', quickpickStep({ items: kinds }))
   *   .run({ title: 'New project' });
   * ```
   */
  wizard(): WizardBuilder<Record<never, never>>;
}

/**
 * Injects the application's {@link QuickInputService}.
 *
 * @example
 * ```ts
 * inject: { ask: QuickInput }
 * ```
 *
 * @group Injection tokens
 */
export const QuickInput: ServiceToken<QuickInputService> =
  serviceToken<QuickInputService>('framework.quickInput');

/**
 * Builds the quick input service over a capability.
 *
 * @example
 * ```ts
 * const ask = createQuickInputService(capability);
 * const chosen = await ask.one(items);
 * ```
 */
export function createQuickInputService(capability: QuickInputCapability): QuickInputService {
  return {
    one: (items, options) => pickOne(capability, items, options),
    many: (items, options) => pickMany(capability, items, options),
    text: (options) => inputText(capability, options),
    wizard: () => createWizard(capability),
  };
}

/**
 * The service as one operation has it: what is asked through it also closes when
 * `signal` aborts.
 *
 * @internal
 */
export function quickInputUntil(
  service: QuickInputService,
  signal: AbortSignal
): QuickInputService {
  const until = <T extends { readonly signal?: AbortSignal }>(options: T | undefined): T =>
    ({ ...options, signal: eitherSignal(options?.signal, signal) }) as T;
  return {
    one: (items, options) => service.one(items, until(options)),
    many: (items, options) => service.many(items, until(options)),
    text: (options) => service.text(until(options)),
    wizard: () => wizardUntil(service.wizard(), signal),
  };
}
