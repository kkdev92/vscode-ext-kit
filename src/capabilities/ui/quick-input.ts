/**
 * Promise-based QuickPick/InputBox helpers above the quick-input platform port.
 *
 * Each invocation owns one native control plus every listener it installs.
 * Accept, hide, abort, async item failure, and validation failure converge on a
 * guarded settlement path that detaches listeners before disposing the UI.
 * User dismissal and operation cancellation resolve `undefined`; failures in
 * item loading or validation reject.
 *
 * The display builders at the end of this file are pure data helpers. They
 * intentionally return structural icon/button values, keeping consumer models
 * and unit tests independent of a `vscode` runtime.
 */
import type {
  QuickInputButtonLike,
  ResourceUri,
  QuickInputCapability,
  QuickPickItemLike,
  QuickPickLike,
} from '../../foundation/platform/ports.js';
import {
  SEPARATOR_KIND,
  acceptValidatedInput,
  onPickAccepted,
  openQuickSession,
  showPickItems,
} from './quick-session.js';

/**
 * A quick pick item carrying a strongly-typed value, separating what is
 * *displayed* (label/description/detail/icon) from what the caller actually
 * wants back. Build these with `toPickItem` rather than by hand.
 */
export interface PickItem<T> extends QuickPickItemLike {
  /** The value associated with this item, returned to the caller on selection. */
  readonly value: T;
}

/**
 * A row that only groups the ones below it. Nobody can choose it, so it is part
 * of the list and of no answer. Build one with {@link toPickSeparator}.
 */
export interface PickSeparator extends QuickPickItemLike {
  readonly kind: -1;
}

/**
 * Creates a non-selectable separator for grouping items in a QuickPick list.
 * Mix these into the list of a picker, or of a step of a wizard. What was chosen
 * still has the type of the other rows.
 *
 * @param label - Text shown on the separator (default: empty)
 * @returns An item that renders as a visual group divider
 *
 * @example
 * ```ts
 * const chosen = await ask.one([
 *   toPickSeparator('Recent'),
 *   toPickItem('a', { label: 'A' }),
 *   toPickSeparator('All'),
 *   toPickItem('b', { label: 'B' }),
 * ]);
 * chosen?.value; // 'a' or 'b'
 * ```
 */
export function toPickSeparator(label = ''): PickSeparator {
  return { label, kind: SEPARATOR_KIND };
}

/** Options accepted by `pickOne` and `pickMany`. */
export interface PickOptions<T extends QuickPickItemLike = QuickPickItemLike> {
  /** Title shown at the top of the picker. */
  readonly title?: string;
  /** Placeholder text shown in the empty filter box. */
  readonly placeHolder?: string;
  /** Instructional text shown below the filter box and above the items. */
  readonly prompt?: string;
  /** Include item descriptions when filtering (default: false). */
  readonly matchOnDescription?: boolean;
  /** Include item details when filtering (default: false). */
  readonly matchOnDetail?: boolean;
  /**
   * Leave the list where it is when the `items` of the open picker are
   * replaced, as {@link onTriggerItemButton} does to take a row out (default:
   * false, which scrolls back to the top). The highlight goes to the first row
   * either way.
   */
  readonly keepScrollPosition?: boolean;
  /** Keep the picker open when focus moves elsewhere (default: false). */
  readonly ignoreFocusOut?: boolean;
  /**
   * Called whenever the highlighted item changes. Runs inside the platform
   * event callback: handle expected errors locally, because a thrown exception
   * is not converted into a rejected pick promise.
   */
  readonly onDidSelectItem?: (item: Exclude<T, PickSeparator>) => unknown;
  /**
   * Buttons shown in the picker's title bar. Build them with `toPickButton`
   * and handle presses with {@link onTriggerButton}.
   */
  readonly buttons?: readonly QuickInputButtonLike[];
  /**
   * Called when one of {@link buttons} is pressed. The picker stays open —
   * call `picker.hide()` to dismiss it, which resolves the pick with
   * `undefined`. Compare `button` by identity against the one you built.
   * Handle expected errors locally; callback exceptions propagate from the
   * platform event rather than settling the pick promise.
   */
  readonly onTriggerButton?: (button: QuickInputButtonLike, picker: QuickPickLike<T>) => void;
  /**
   * Called when an inline button on an item is pressed. The picker stays
   * open, so a row-level action can update the list in place.
   * Callback exceptions follow the same platform-event behavior as
   * {@link PickOptions.onTriggerButton}.
   *
   * @example
   * ```ts
   * const remove = toPickButton('trash', { tooltip: 'Delete' });
   * const chosen = await pickOne(ui, keys.map((key) =>
   *   ({ ...toPickItem(key, { label: key }), buttons: [remove] })), {
   *   onTriggerItemButton: (_button, item, picker) => {
   *     picker.items = picker.items.filter((candidate) => candidate !== item);
   *   },
   * });
   * ```
   */
  readonly onTriggerItemButton?: (
    button: QuickInputButtonLike,
    item: Exclude<T, PickSeparator>,
    picker: QuickPickLike<T>
  ) => void;
  /**
   * Cancels the pick: aborting hides the picker and resolves `undefined`.
   * `context.ask` does that with the operation's own signal besides this one. With
   * an injected service, pass `context.signal`.
   */
  readonly signal?: AbortSignal;
}

/**
 * A row that the platform reported as chosen, highlighted or pressed on. It never
 * reports a separator as any of these, which the type of the list cannot say.
 */
function asRow<T extends QuickPickItemLike>(item: T): Exclude<T, PickSeparator> {
  return item as Exclude<T, PickSeparator>;
}

/**
 * Shows a quick pick and settles exactly once.
 *
 * Disposing a *visible* quick pick makes VS Code fire `onDidHide`, so every
 * exit path re-enters the hide handler. The promise is claimed before tearing
 * down — without this guard an async item rejection loses the race to
 * `onDidHide`'s `resolve(undefined)` and the error is swallowed.
 */
function pickFromQuickPick<T extends QuickPickItemLike>(
  capability: QuickInputCapability,
  items: readonly T[] | Thenable<readonly T[]>,
  opts: PickOptions<T> | undefined,
  many: boolean
): Promise<Exclude<T, PickSeparator> | Exclude<T, PickSeparator>[] | undefined> {
  if (opts?.signal?.aborted === true) {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve, reject) => {
    const quickPick = capability.createQuickPick<T>();
    const session = openQuickSession(quickPick);

    quickPick.title = opts?.title;
    quickPick.placeholder = opts?.placeHolder;
    quickPick.prompt = opts?.prompt;
    quickPick.matchOnDescription = opts?.matchOnDescription ?? false;
    quickPick.matchOnDetail = opts?.matchOnDetail ?? false;
    if (opts?.keepScrollPosition !== undefined) {
      quickPick.keepScrollPosition = opts.keepScrollPosition;
    }
    quickPick.ignoreFocusOut = opts?.ignoreFocusOut ?? false;
    quickPick.canSelectMany = many;
    if (opts?.buttons !== undefined) {
      quickPick.buttons = opts.buttons;
    }

    session.own(
      onPickAccepted(quickPick, many, asRow, (answer) => {
        session.settle(() => {
          resolve(answer);
        });
      }),
      quickPick.onDidHide(() => {
        session.settle(() => {
          resolve(undefined);
        });
      })
    );

    // Handing the picker to the callback is what makes buttons useful at all:
    // a press usually has to mutate the list it was pressed in (drop the row,
    // refresh it, mark it busy) and only the live picker can do that.
    const { onTriggerButton, onTriggerItemButton, onDidSelectItem } = opts ?? {};
    if (onTriggerButton !== undefined) {
      session.own(
        quickPick.onDidTriggerButton((button) => {
          onTriggerButton(button, quickPick);
        })
      );
    }
    if (onTriggerItemButton !== undefined) {
      session.own(
        quickPick.onDidTriggerItemButton((event) => {
          onTriggerItemButton(event.button, asRow(event.item), quickPick);
        })
      );
    }
    if (onDidSelectItem !== undefined) {
      session.own(
        quickPick.onDidChangeActive((active) => {
          if (active[0] !== undefined) {
            onDidSelectItem(asRow(active[0]));
          }
        })
      );
    }

    session.hideOn(opts?.signal);

    showPickItems(quickPick, items, session, (error) => {
      session.settle(() => {
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  });
}

/**
 * Shows a QuickPick for single item selection.
 *
 * `items` may be a plain array or a `Thenable`/`Promise`, in which case the
 * picker opens immediately with a busy indicator while the items resolve —
 * useful when building the list requires an API call or file system scan.
 *
 * @param capability - The quick-input surface (inject {@link QuickInput}, or
 *   use the standalone `pickOne` re-export bound to VS Code)
 * @param items - Items to display, or a promise that resolves to them
 * @param opts - QuickPick options
 * @returns Selected item or undefined if cancelled
 *
 * @example
 * ```ts
 * const selected = await pickOne(ui, [
 *   toPickItem(1, { label: 'Option 1' }),
 *   toPickItem(2, { label: 'Option 2' }),
 * ], { placeHolder: 'Select an option', signal: context.signal });
 * if (selected) {
 *   console.log(selected.value);
 * }
 * ```
 */
export async function pickOne<T extends QuickPickItemLike>(
  capability: QuickInputCapability,
  items: readonly T[] | Thenable<readonly T[]>,
  opts?: PickOptions<T>
): Promise<Exclude<T, PickSeparator> | undefined> {
  return (await pickFromQuickPick(capability, items, opts, false)) as
    Exclude<T, PickSeparator> | undefined;
}

/**
 * Shows a QuickPick for multiple item selection.
 *
 * @param capability - The quick-input surface (inject {@link QuickInput}, or
 *   use the standalone `pickMany` re-export bound to VS Code)
 * @param items - Items to display, or a promise that resolves to them
 * @param opts - QuickPick options
 * @returns Array of selected items or undefined if cancelled
 *
 * @example
 * ```ts
 * const selected = await pickMany(ui, [
 *   toPickItem('a', { label: 'Feature A', picked: true }),
 *   toPickItem('b', { label: 'Feature B' }),
 * ]);
 * ```
 */
export async function pickMany<T extends QuickPickItemLike>(
  capability: QuickInputCapability,
  items: readonly T[] | Thenable<readonly T[]>,
  opts?: PickOptions<T>
): Promise<Exclude<T, PickSeparator>[] | undefined> {
  return (await pickFromQuickPick(capability, items, opts, true)) as
    Exclude<T, PickSeparator>[] | undefined;
}

/** Options for `inputText`. */
export interface InputTextOptions {
  /** Title shown at the top of the input box. */
  readonly title?: string;
  /** Prompt text to display. */
  readonly prompt: string;
  /** Placeholder text. */
  readonly placeHolder?: string;
  /** Initial value. */
  readonly value?: string;
  /**
   * The part of {@link value} that is selected when the box opens: the index of
   * its first character and the index after its last (default: all of it). With
   * two equal numbers nothing is selected, and the cursor is put there.
   *
   * @example
   * ```ts
   * // Typing replaces the name and leaves the extension.
   * const renamed = await inputText(ui, {
   *   prompt: 'New name',
   *   value: 'notes.md',
   *   valueSelection: [0, 'notes'.length],
   * });
   * ```
   */
  readonly valueSelection?: readonly [start: number, end: number];
  /** Password input mode. */
  readonly password?: boolean;
  /**
   * Validation function. May be asynchronous. A non-empty message blocks
   * acceptance; a thrown/rejected error rejects `inputText`.
   */
  readonly validate?: (value: string) => string | undefined | Promise<string | undefined>;
  /**
   * Keep the input box open when focus moves elsewhere (default: `false`,
   * matching `vscode.window.showInputBox`'s own default).
   */
  readonly ignoreFocusOut?: boolean;
  /**
   * Cancels the input: aborting hides the box and resolves `undefined`. As for a
   * pick, `context.ask` has the operation's own signal without this.
   */
  readonly signal?: AbortSignal;
}

/**
 * Shows an InputBox for text input with optional validation.
 *
 * The value is validated as the user types (debounced) and once more,
 * without debouncing, when they accept; acceptance is blocked while the
 * validator returns a message.
 *
 * @param capability - The quick-input surface (inject {@link QuickInput}, or
 *   use the standalone `inputText` re-export bound to VS Code)
 * @param opts - InputBox options including prompt, placeholder, and validation
 * @returns User input string or undefined if cancelled
 *
 * @example
 * ```ts
 * const name = await inputText(ui, {
 *   prompt: 'Enter your name',
 *   validate: (value) => (value.length < 2 ? 'Name must be at least 2 characters' : undefined),
 * });
 * ```
 */
export function inputText(
  capability: QuickInputCapability,
  opts: InputTextOptions
): Promise<string | undefined> {
  if (opts.signal?.aborted === true) {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve, reject) => {
    const inputBox = capability.createInputBox();
    const session = openQuickSession(inputBox);

    inputBox.title = opts.title;
    inputBox.prompt = opts.prompt;
    inputBox.placeholder = opts.placeHolder;
    inputBox.password = opts.password ?? false;
    inputBox.ignoreFocusOut = opts.ignoreFocusOut ?? false;
    if (opts.value !== undefined) {
      inputBox.value = opts.value;
    }
    if (opts.valueSelection !== undefined) {
      inputBox.valueSelection = opts.valueSelection;
    }

    acceptValidatedInput(
      inputBox,
      session,
      opts.validate,
      (value) => {
        session.settle(() => {
          resolve(value);
        });
      },
      (error) => {
        session.settle(() => {
          reject(error instanceof Error ? error : new Error(String(error)));
        });
      }
    );
    session.own(
      inputBox.onDidHide(() => {
        session.settle(() => {
          resolve(undefined);
        });
      })
    );

    session.hideOn(opts.signal);

    inputBox.show();
  });
}

/** Display options accepted by {@link toPickItem}. */
export interface PickItemDisplay {
  /** A human-readable string which is rendered prominently. */
  readonly label: string;
  /** A human-readable string which is rendered less prominently on the same line. */
  readonly description?: string;
  /** A human-readable string which is rendered less prominently on a separate line. */
  readonly detail?: string;
  /**
   * A codicon name (e.g. `'file'`), or an already-built icon.
   *
   * A name becomes `{ id }`, which is what a `vscode.ThemeIcon` is —
   * VS Code recognises one by its `id`, not by its constructor, so this needs
   * no platform call and the helper stays callable in a unit test.
   */
  readonly icon?: string | { readonly id: string };
  /**
   * Whether this item starts ticked. Only where several items can be picked:
   * `pickMany` and a wizard step with `canPickMany`.
   */
  readonly picked?: boolean;
  /** Keeps the item visible even when filtered out by the user's typed input. */
  readonly alwaysShow?: boolean;
  /**
   * Inline buttons rendered on this item. Build them with
   * {@link toPickButton} and handle presses with
   * `PickOptions.onTriggerItemButton` — without a handler they render
   * but do nothing.
   */
  readonly buttons?: readonly QuickInputButtonLike[];
  /**
   * A resource URI. When set, VS Code derives the label/description/icon
   * from the file (name, path, and file-icon-theme icon) for any of those
   * fields left unset.
   */
  readonly resourceUri?: ResourceUri;
}

/**
 * Builds a type-safe {@link PickItem} from a value and its display options.
 * Keeps the value your code cares about separate from the label string the
 * user sees, so callers never need to parse a label back into data.
 *
 * @param value - The value to return when this item is selected
 * @param display - Label, description, icon, and other display options
 * @returns A quick pick item carrying `value`
 *
 * @example
 * ```typescript
 * const items = [
 *   toPickItem('feature', { label: 'Feature', description: 'New feature' }),
 *   toPickItem('fix', { label: 'Bug Fix', description: 'Fix a bug', icon: 'bug' }),
 * ];
 * const selected = await ask.one(items);
 * if (selected) {
 *   console.log(selected.value); // 'feature' | 'fix', not a label string
 * }
 * ```
 */
export function toPickItem<T>(value: T, display: PickItemDisplay): PickItem<T> {
  return {
    value,
    label: display.label,
    ...(display.description === undefined ? {} : { description: display.description }),
    ...(display.detail === undefined ? {} : { detail: display.detail }),
    ...(display.icon === undefined
      ? {}
      : {
          iconPath: typeof display.icon === 'string' ? { id: display.icon } : display.icon,
        }),
    ...(display.picked === undefined ? {} : { picked: display.picked }),
    ...(display.alwaysShow === undefined ? {} : { alwaysShow: display.alwaysShow }),
    ...(display.buttons === undefined ? {} : { buttons: display.buttons }),
    ...(display.resourceUri === undefined ? {} : { resourceUri: display.resourceUri }),
  };
}

/** Options accepted by {@link toPickButton}. */
export interface PickButtonOptions {
  /** Tooltip shown when hovering over the button. */
  readonly tooltip?: string;
  /**
   * Where the button is rendered, as a {@link PickButtonLocation} (default: the
   * title bar).
   *
   * Ignored for buttons attached to an item via
   * {@link PickItemDisplay.buttons} — VS Code always renders those inline on
   * the item itself.
   */
  readonly location?: number;
  /**
   * Makes this a toggle button with the given initial checked state.
   *
   * VS Code updates `checked` **in place** on the returned button before
   * firing its trigger event, so read the state back off the same button
   * object inside the handler rather than tracking it separately.
   */
  readonly toggled?: boolean;
}

/**
 * Builds a `QuickInputButtonLike`, accepting a codicon name in place
 * of a hand-built theme icon the same way {@link toPickItem}
 * does for item icons.
 *
 * Pass the result to `PickOptions.buttons` (title bar) or
 * {@link PickItemDisplay.buttons} (inline on a row), and handle presses with
 * `PickOptions.onTriggerButton` / `PickOptions.onTriggerItemButton`.
 * A button with no handler renders but does nothing.
 *
 * @param icon - A codicon name (e.g. `'refresh'`) or an explicit icon path
 * @param opts - Tooltip, render location, and toggle state
 * @returns A button usable as a QuickPick/InputBox button or an item button
 *
 * @example
 * ```typescript
 * const refresh = toPickButton('refresh', { tooltip: 'Reload the list' });
 * const chosen = await ask.one(items, {
 *   buttons: [refresh],
 *   onTriggerButton: (button, picker) => {
 *     if (button === refresh) picker.items = reload();
 *   },
 * });
 * ```
 */
export function toPickButton(
  icon: string | { readonly id: string },
  opts: PickButtonOptions = {}
): QuickInputButtonLike {
  return {
    iconPath: typeof icon === 'string' ? { id: icon } : icon,
    ...(opts.tooltip === undefined ? {} : { tooltip: opts.tooltip }),
    ...(opts.location === undefined ? {} : { location: opts.location }),
    // Attach `toggle` only when one was asked for — its presence is what makes
    // a button a toggle, and `toggled: false` still has to produce one.
    ...(opts.toggled === undefined ? {} : { toggle: { checked: opts.toggled } }),
  };
}
