/**
 * The parts every quick input interaction shares, whichever API shows it: the
 * one-shot pickers and input box, and the steps of a wizard.
 *
 * Each of them creates one native widget for one answer, and has to get the
 * same things right: produce the answer exactly once, release every listener
 * and the widget whichever way the interaction ends, close when the caller's
 * signal aborts, keep a picker open on an Enter that selected nothing, and
 * validate what was typed. What differs between them is the shape of the
 * answer, so that is all the callers supply.
 *
 * @internal
 */
import { isThenable } from '../../foundation/internal/thenable.js';
import type {
  InputBoxLike,
  PlatformRegistration,
  QuickPickItemLike,
  QuickPickLike,
} from '../../foundation/platform/ports.js';
import { debounce } from '../std/timing.js';

/**
 * How long typing must pause before live validation runs: the delay VS Code
 * applies to the `validateInput` of its own `showInputBox`.
 */
const VALIDATE_DEBOUNCE_MS = 100;

/** `vscode.QuickPickItemKind.Separator` — a stable public API constant. */
export const SEPARATOR_KIND = -1;

/** A signal that aborts when either of two does, or the one that there is. */
export function eitherSignal(
  one: AbortSignal | undefined,
  other: AbortSignal | undefined
): AbortSignal | undefined {
  if (one === undefined || other === undefined || one === other) {
    return one ?? other;
  }
  return AbortSignal.any([one, other]);
}

/** The lifetime of one widget shown for one answer. */
export interface QuickSession {
  /** Whether the interaction has produced its outcome. */
  readonly settled: boolean;
  /** Subscriptions to release, in this order, once the interaction ends. */
  own(...registrations: readonly PlatformRegistration[]): void;
  /** Hides the widget when `signal` aborts. Hiding ends the interaction as a cancellation. */
  hideOn(signal: AbortSignal | undefined): void;
  /**
   * Ends the interaction: runs `outcome`, then releases the subscriptions, the
   * abort listener and the widget. Only the first call does anything, so a
   * teardown path that re-enters (disposing fires the hide event) cannot
   * settle twice.
   */
  settle(outcome: () => void): void;
}

/**
 * Starts the bookkeeping for one widget.
 *
 * Listeners are released explicitly rather than left to the widget's
 * `dispose()`, so no adapter can leak a subscription per interaction.
 */
export function openQuickSession(widget: { hide(): void; dispose(): void }): QuickSession {
  const registrations: PlatformRegistration[] = [];
  let removeAbortListener: (() => void) | undefined;
  let settled = false;

  return {
    get settled(): boolean {
      return settled;
    },
    own(...owned): void {
      registrations.push(...owned);
    },
    hideOn(signal): void {
      if (signal === undefined) {
        return;
      }
      const onAbort = (): void => {
        // hide() fires the hide event, which the caller settles as a cancellation.
        widget.hide();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      removeAbortListener = () => {
        signal.removeEventListener('abort', onAbort);
      };
    },
    settle(outcome): void {
      if (settled) {
        return;
      }
      settled = true;
      outcome();
      for (const registration of registrations) {
        registration.dispose();
      }
      removeAbortListener?.();
      widget.dispose();
    },
  };
}

/**
 * Subscribes to Enter on a picker and calls `accept` when it is an answer.
 *
 * The platform fires accept for Enter even when no item is selected: the filter
 * matched nothing, or an asynchronous list has not arrived. With single
 * selection that is not an answer. The picker stays open, as the platform's own
 * `showQuickPick` does; closing would report a cancellation the user never
 * asked for. With multiple selection an empty selection is an answer.
 *
 * `pick` turns an item into what the caller reports for it.
 */
export function onPickAccepted<T extends QuickPickItemLike, R>(
  quickPick: QuickPickLike<T>,
  many: boolean,
  pick: (item: T) => R,
  accept: (answer: R | R[]) => void
): PlatformRegistration {
  return quickPick.onDidAccept(() => {
    if (many) {
      accept(quickPick.selectedItems.map(pick));
      return;
    }
    const selected = quickPick.selectedItems[0];
    if (selected !== undefined) {
      accept(pick(selected));
    }
  });
}

/**
 * Says of a row whether the picker opens with it marked: ticked where several
 * can be picked, highlighted where one can.
 */
export type MarkRow<T> = (item: T) => boolean;

/**
 * Puts a list in a picker and marks the rows it opens with. Without `marks`
 * those are the ones that say `picked`, where several can be picked.
 *
 * The platform reads `picked` only in its one-call picker. A picker built
 * piece by piece takes its initial ticks through `selectedItems` and its
 * highlight through `activeItems`. Both keep only items already in the list,
 * hence the order.
 *
 * Throws for something that is not a list, which an endpoint can answer in
 * place of one. The platform would throw as well, and say that it cannot read
 * a property of `undefined`.
 */
function fillPicker<T extends QuickPickItemLike>(
  quickPick: QuickPickLike<T>,
  items: readonly T[],
  marks: MarkRow<T> | undefined
): void {
  const given: unknown = items;
  if (!Array.isArray(given)) {
    throw new TypeError(`A picker takes a list of items, not ${String(given)}.`);
  }
  quickPick.items = items;
  const isMarked = marks ?? ((item: T): boolean => quickPick.canSelectMany && item.picked === true);
  const marked = items.filter((item) => item.kind !== SEPARATOR_KIND && isMarked(item));
  if (marked.length === 0) {
    return;
  }
  if (quickPick.canSelectMany) {
    quickPick.selectedItems = marked;
  } else {
    quickPick.activeItems = marked.slice(0, 1);
  }
}

/**
 * Shows a picker with its items.
 *
 * A list that is already here is assigned before `show()`, so it never flashes
 * empty and never raises the busy indicator. A list that is still on its way
 * opens the picker busy and fills it when it arrives, unless the interaction
 * has ended by then; if it never arrives, or turns out to be no list, `fail`
 * receives the reason.
 */
export function showPickItems<T extends QuickPickItemLike>(
  quickPick: QuickPickLike<T>,
  items: readonly T[] | Thenable<readonly T[]>,
  session: QuickSession,
  fail: (error: unknown) => void,
  marks?: MarkRow<T>
): void {
  if (!isThenable(items)) {
    fillPicker(quickPick, items, marks);
    quickPick.show();
    return;
  }

  quickPick.busy = true;
  quickPick.show();
  items
    .then((resolved) => {
      if (session.settled) {
        return;
      }
      fillPicker(quickPick, resolved, marks);
      quickPick.busy = false;
    })
    .then(undefined, fail);
}

/**
 * Subscribes to an input box's typing and Enter.
 *
 * Without `validate`, Enter accepts whatever was typed. With it, validation
 * runs as the user types, debounced so an asynchronous validator is not called
 * on every keystroke, and a result for a value the box no longer holds is
 * dropped. Enter validates once more without the debounce, with the box
 * disabled and busy meanwhile, and accepts only a value that has no message.
 * A validator that throws or rejects reaches `fail`.
 */
export function acceptValidatedInput(
  inputBox: InputBoxLike,
  session: QuickSession,
  validate: ((value: string) => string | undefined | PromiseLike<string | undefined>) | undefined,
  accept: (value: string) => void,
  fail: (error: unknown) => void
): void {
  if (validate === undefined) {
    session.own(
      inputBox.onDidAccept(() => {
        accept(inputBox.value);
      })
    );
    return;
  }

  const debouncedValidate = debounce((value: string) => {
    try {
      Promise.resolve(validate(value)).then((message) => {
        if (session.settled || inputBox.value !== value) {
          return;
        }
        inputBox.validationMessage = message;
      }, fail);
    } catch (error) {
      fail(error);
    }
  }, VALIDATE_DEBOUNCE_MS);

  session.own(
    {
      dispose: () => {
        debouncedValidate.cancel();
      },
    },
    inputBox.onDidChangeValue((value) => {
      debouncedValidate(value);
    }),
    inputBox.onDidAccept(() => {
      const value = inputBox.value;
      debouncedValidate.cancel();
      inputBox.enabled = false;
      inputBox.busy = true;
      try {
        Promise.resolve(validate(value)).then((message) => {
          if (session.settled) {
            return;
          }
          inputBox.enabled = true;
          inputBox.busy = false;
          if (message !== undefined && message !== '') {
            inputBox.validationMessage = message;
            return;
          }
          accept(value);
        }, fail);
      } catch (error) {
        fail(error);
      }
    })
  );
}
