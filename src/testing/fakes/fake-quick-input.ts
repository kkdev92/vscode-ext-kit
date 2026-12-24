/**
 * Stateful QuickPick/InputBox fakes for TestHost and capability tests.
 *
 * They model the lifecycle edges framework code depends on—show, hide,
 * re-entrant disposal, subscription removal and scripted user events. They do
 * not model workbench rendering, focus timing, filtering/scoring, keyboard
 * navigation or VS Code's validation UI. Use an Extension Host test when one of
 * those platform behaviors is the subject.
 */
import { SEPARATOR_KIND } from '../../capabilities/ui/quick-session.js';
import type {
  InputBoxLike,
  PlatformRegistration,
  QuickInputButtonLike,
  QuickInputCapability,
  QuickPickItemLike,
  QuickPickLike,
} from '../../foundation/platform/ports.js';

/** Small idempotent event registry shared by both stateful controls. */
class Listeners<T> {
  private readonly listeners = new Set<(event: T) => void>();

  add(listener: (event: T) => void): PlatformRegistration {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  fire(event: T): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}

/**
 * What a person does with an input, queued with {@link FakeQuickInput._respondWith}.
 *
 * - A string is the text typed into an input box, or the label of the row chosen
 *   in a picker.
 * - A list of labels is what ends up ticked in a picker that takes several rows.
 * - A function chooses by anything else a row has: the first row it accepts, or
 *   every such row where several can be ticked.
 * - `undefined` is Escape.
 */
export type FakeQuickInputAnswer<T extends QuickPickItemLike = QuickPickItemLike> =
  string | readonly string[] | ((row: T) => boolean) | undefined;

/** Hands one answer to an input that is open. */
type Respond = (answer: FakeQuickInputAnswer) => void;

/**
 * Runs `action` once the code that opened the input has returned. The platform
 * reports what a person did from a later turn too, never from inside `show()`.
 */
const afterwards = (action: () => void): void => {
  void Promise.resolve().then(action);
};

/** The error for an answer that the input it reached cannot take. */
function misfit(
  answer: FakeQuickInputAnswer,
  input: string,
  name: string | undefined,
  reason: string
): Error {
  const shown = typeof answer === 'function' ? 'a function' : JSON.stringify(answer);
  const which = name === undefined ? input : `${input} "${name}"`;
  return new Error(`_respondWith(${shown}) does not fit the ${which}: ${reason}`);
}

/** The labels an error names: enough to see the mistake in, not a whole long list. */
function quoted(labels: readonly string[]): string {
  const first = labels.slice(0, 10).map((label) => JSON.stringify(label));
  const others = labels.length - first.length;
  return `${first.join(', ')}${others > 0 ? `, and ${String(others)} more` : ''}`;
}

/** The rows an answer stands for, or an error that names the ones there are. */
function chosenRows<T extends QuickPickItemLike>(
  quickPick: QuickPickLike<T>,
  answer: Exclude<FakeQuickInputAnswer, undefined>
): readonly T[] {
  const rows = quickPick.items.filter((item) => item.kind !== SEPARATOR_KIND);
  const refuse = (reason: string): Error =>
    misfit(answer, 'picker', quickPick.title ?? quickPick.placeholder, reason);
  const offered =
    rows.length === 0 ? 'It is empty.' : `Its rows are ${quoted(rows.map((row) => row.label))}.`;

  if (typeof answer === 'function') {
    const accepted = rows.filter((row) => answer(row));
    if (accepted.length === 0) {
      throw refuse(`the function accepts none of its rows. ${offered}`);
    }
    return quickPick.canSelectMany ? accepted : accepted.slice(0, 1);
  }

  const labels = typeof answer === 'string' ? [answer] : answer;
  if (!quickPick.canSelectMany && labels.length !== 1) {
    throw refuse('it takes one row.');
  }
  const missing = labels.filter((label) => !rows.some((row) => row.label === label));
  if (missing.length > 0) {
    throw refuse(`it has no row ${quoted(missing)}. ${offered}`);
  }
  const named = rows.filter((row) => labels.includes(row.label));
  return quickPick.canSelectMany ? named : named.slice(0, 1);
}

/** A scriptable quick pick using the managed service's hide/dispose model. */
export interface FakeQuickPick<
  T extends QuickPickItemLike = QuickPickItemLike,
> extends QuickPickLike<T> {
  /** Whether `show()` has been called and the input not yet hidden. */
  readonly visible: boolean;
  /** Whether `dispose()` has been called. */
  readonly disposed: boolean;
  /** Number of listeners still attached, across all events. */
  readonly listenerCount: number;
  /**
   * Fires `onDidAccept`, like the user pressing Enter. With `selected`, the
   * selection is set to it first. Without, what is ticked now is accepted, or
   * the highlighted row where only one can be picked.
   */
  _accept(selected?: readonly T[]): void;
  /** Fires `onDidHide`, like the user pressing Escape. */
  _hide(): void;
  /** Sets the active (highlighted) items and fires `onDidChangeActive`. */
  _setActive(active: readonly T[]): void;
  /** Sets the filter text and fires `onDidChangeValue`. */
  _type(value: string): void;
  /** Fires `onDidTriggerButton` with the given button. */
  _triggerButton(button: QuickInputButtonLike): void;
  /** Fires `onDidTriggerItemButton` for a button on an item. */
  _triggerItemButton(button: QuickInputButtonLike, item: T): void;
}

/** A scriptable input box using the managed service's hide/dispose model. */
export interface FakeInputBox extends InputBoxLike {
  readonly visible: boolean;
  readonly disposed: boolean;
  readonly listenerCount: number;
  /** Sets the value and fires `onDidChangeValue`, like the user typing. */
  _type(value: string): void;
  /** Fires `onDidAccept`, like the user pressing Enter. */
  _accept(): void;
  /** Fires `onDidHide`, like the user pressing Escape. */
  _hide(): void;
  /** Fires `onDidTriggerButton` with the given button. */
  _triggerButton(button: QuickInputButtonLike): void;
}

/**
 * A fake quick-input capability that records every quick pick and input box
 * it creates and lets tests drive them through `_`-prefixed controls.
 */
export interface FakeQuickInput extends QuickInputCapability {
  /** Every quick pick created, in order, including disposed ones. */
  readonly quickPicks: readonly FakeQuickPick[];
  /** Every input box created, in order, including disposed ones. */
  readonly inputBoxes: readonly FakeInputBox[];
  /**
   * Queues what the person does with the next input that opens, so a test can
   * say it before it runs the command that asks. An input that is open already
   * takes it at once.
   *
   * Each input takes one answer, in the order they were queued. A picker whose
   * list is still loading waits for it first. An input box takes another when
   * its validation turns the text down, as a person would type again. An input
   * with no answer stays open, to be driven through {@link quickPicks} and
   * {@link inputBoxes}.
   *
   * An answer that does not fit is an error where the input was opened, so the
   * command that asked rejects with it: a label that no row has, for one. It
   * names the rows there were.
   *
   * @example
   * ```ts
   * const ui = createFakeQuickInput();
   * ui._respondWith('Two');
   * const chosen = await pickOne(ui, [{ label: 'One' }, { label: 'Two' }]);
   * expect(chosen?.label).toBe('Two');
   * ```
   */
  _respondWith<T extends QuickPickItemLike = QuickPickItemLike>(
    answer: FakeQuickInputAnswer<T>
  ): void;
}

/**
 * Creates a fake quick-input capability.
 *
 * Deliberately makes hide delivery synchronous: `hide()` on a visible input
 * fires `onDidHide`, and disposing a visible input first follows that hide
 * path. This pins the re-entrant cleanup edge the managed service is designed
 * to tolerate. The public VS Code contract says disposal first hides a visible
 * input and forbids later access; this fake's exact callback timing and its
 * behavior after disposal are deterministic test choices, not extra platform
 * guarantees.
 *
 * Note what cannot be checked here. The real capability hands back
 * `vscode.window.createQuickPick()` untouched, so a suite comparing this fake
 * against the adapter would only prove structural agreement. Rendering, event
 * scheduling and behavior outside the public lifecycle contract require a real
 * Extension Host.
 *
 * @example
 * ```ts
 * const ui = createFakeQuickInput();
 * const pick = ui.createQuickPick<{ label: string }>();
 * pick.items = [{ label: 'One' }, { label: 'Two' }];
 * let accepted = false;
 * pick.onDidAccept(() => { accepted = true; });
 * ui.quickPicks[0]?._accept([pick.items[1]!]);
 * expect(accepted).toBe(true);
 * ```
 */
export function createFakeQuickInput(): FakeQuickInput {
  const quickPicks: FakeQuickPick[] = [];
  const inputBoxes: FakeInputBox[] = [];
  const answers: FakeQuickInputAnswer[] = [];
  /** The inputs that are open with no answer yet, the last one opened last. */
  const unanswered: Respond[] = [];

  /** Gives an input the next answer, or has it wait for one. */
  const ask = (respond: Respond): void => {
    if (answers.length === 0) {
      unanswered.push(respond);
      return;
    }
    respond(answers.shift());
  };
  /** Drops the claim of an input that closed. */
  const withdraw = (respond: Respond): void => {
    const index = unanswered.indexOf(respond);
    if (index !== -1) {
      unanswered.splice(index, 1);
    }
  };

  return {
    quickPicks,
    inputBoxes,
    backButton: { iconPath: 'arrow-left', tooltip: 'Back' },

    _respondWith<T extends QuickPickItemLike>(answer: FakeQuickInputAnswer<T>): void {
      const given = answer as FakeQuickInputAnswer;
      const open = unanswered.at(-1);
      if (open === undefined) {
        answers.push(given);
        return;
      }
      // Withdrawn after it was taken: one that does not fit throws, and leaves
      // the input waiting for one that does.
      open(given);
      withdraw(open);
    },

    createQuickPick<T extends QuickPickItemLike>(): QuickPickLike<T> {
      const accept = new Listeners<void>();
      const hide = new Listeners<void>();
      const changeValue = new Listeners<string>();
      const changeActive = new Listeners<readonly T[]>();
      const triggerButton = new Listeners<QuickInputButtonLike>();
      const triggerItemButton = new Listeners<{
        readonly button: QuickInputButtonLike;
        readonly item: T;
      }>();

      let visible = false;
      let disposed = false;
      let busy = false;
      let items: readonly T[] = [];
      let activeItems: readonly T[] = [];
      let selectedItems: readonly T[] = [];
      /** An answer that arrived before the list it chooses from. */
      let early: { readonly answer: FakeQuickInputAnswer } | undefined;

      const respond: Respond = (answer) => {
        if (answer !== undefined && busy) {
          early = { answer };
          return;
        }
        const rows = answer === undefined ? undefined : chosenRows(quickPick, answer);
        afterwards(() => {
          if (!visible) {
            return;
          }
          if (rows === undefined) {
            quickPick._hide();
            return;
          }
          // Choosing one row means moving to it. Ticking boxes does not say
          // where the highlight went.
          if (!quickPick.canSelectMany) {
            quickPick._setActive(rows);
          }
          quickPick._accept(rows);
        });
      };

      const fireHideIfVisible = (): void => {
        if (visible) {
          visible = false;
          early = undefined;
          withdraw(respond);
          hide.fire(undefined);
        }
      };

      const quickPick: FakeQuickPick<T> = {
        title: undefined,
        step: undefined,
        totalSteps: undefined,
        placeholder: undefined,
        prompt: undefined,
        value: '',
        canSelectMany: false,
        matchOnDescription: false,
        matchOnDetail: false,
        keepScrollPosition: false,
        ignoreFocusOut: false,
        enabled: true,
        buttons: [],

        get busy(): boolean {
          return busy;
        },
        set busy(next: boolean) {
          busy = next;
          if (!busy && early !== undefined) {
            const { answer } = early;
            early = undefined;
            respond(answer);
          }
        },
        get items(): readonly T[] {
          return items;
        },
        set items(next: readonly T[]) {
          // A disposed control must not be reused. Ignoring this write keeps a
          // stale test reference from mutating the fake's recorded final items;
          // VS Code deliberately leaves post-disposal access unspecified.
          if (!disposed) {
            items = next;
          }
        },
        get activeItems(): readonly T[] {
          return activeItems;
        },
        set activeItems(next: readonly T[]) {
          // As with `selectedItems`, only what the list holds.
          if (!disposed) {
            activeItems = next.filter((item) => items.includes(item));
          }
        },
        get selectedItems(): readonly T[] {
          return selectedItems;
        },
        set selectedItems(next: readonly T[]) {
          // As the platform does, keep only what the list holds: a selection
          // assigned before the items it names is dropped.
          if (!disposed) {
            selectedItems = next.filter((item) => items.includes(item));
          }
        },
        get visible(): boolean {
          return visible;
        },
        get disposed(): boolean {
          return disposed;
        },
        get listenerCount(): number {
          return (
            accept.size +
            hide.size +
            changeValue.size +
            changeActive.size +
            triggerButton.size +
            triggerItemButton.size
          );
        },

        onDidAccept: (listener) => accept.add(listener),
        onDidHide: (listener) => hide.add(listener),
        onDidChangeValue: (listener) => changeValue.add(listener),
        onDidChangeActive: (listener) => changeActive.add(listener),
        onDidTriggerButton: (listener) => triggerButton.add(listener),
        onDidTriggerItemButton: (listener) => triggerItemButton.add(listener),

        show(): void {
          if (!disposed && !visible) {
            visible = true;
            ask(respond);
          }
        },
        hide(): void {
          fireHideIfVisible();
        },
        dispose(): void {
          if (disposed) {
            return;
          }
          // A visible input fires onDidHide on the way out, which means a
          // hide listener runs *during* disposal. Code that disposes from its
          // own hide handler re-enters here, so the guard above matters.
          fireHideIfVisible();
          disposed = true;
        },

        _accept(selected?: readonly T[]): void {
          if (selected !== undefined) {
            selectedItems = selected;
          } else if (!quickPick.canSelectMany && activeItems.length > 0) {
            selectedItems = activeItems.slice(0, 1);
          }
          accept.fire(undefined);
        },
        _hide(): void {
          fireHideIfVisible();
        },
        _setActive(active: readonly T[]): void {
          activeItems = active;
          changeActive.fire(active);
        },
        _type(next: string): void {
          quickPick.value = next;
          changeValue.fire(next);
        },
        _triggerButton(button: QuickInputButtonLike): void {
          triggerButton.fire(button);
        },
        _triggerItemButton(button: QuickInputButtonLike, item: T): void {
          triggerItemButton.fire({ button, item });
        },
      };

      quickPicks.push(quickPick);
      return quickPick;
    },

    createInputBox(): InputBoxLike {
      const accept = new Listeners<void>();
      const hide = new Listeners<void>();
      const changeValue = new Listeners<string>();
      const triggerButton = new Listeners<QuickInputButtonLike>();

      let visible = false;
      let disposed = false;
      let validationMessage: InputBoxLike['validationMessage'];
      /** Whether a queued text was entered and the box has not reacted to it yet. */
      let entered = false;

      const respond: Respond = (answer) => {
        if (answer !== undefined && typeof answer !== 'string') {
          throw misfit(answer, 'input box', inputBox.title ?? inputBox.prompt, 'it takes a text.');
        }
        afterwards(() => {
          if (!visible) {
            return;
          }
          if (answer === undefined) {
            inputBox._hide();
            return;
          }
          inputBox._type(answer);
          entered = true;
          inputBox._accept();
        });
      };

      const fireHideIfVisible = (): void => {
        if (visible) {
          visible = false;
          entered = false;
          withdraw(respond);
          hide.fire(undefined);
        }
      };

      const inputBox: FakeInputBox = {
        title: undefined,
        step: undefined,
        totalSteps: undefined,
        prompt: undefined,
        placeholder: undefined,
        password: false,
        value: '',
        valueSelection: undefined,
        ignoreFocusOut: false,
        busy: false,
        enabled: true,
        buttons: [],

        get validationMessage(): InputBoxLike['validationMessage'] {
          return validationMessage;
        },
        set validationMessage(next: InputBoxLike['validationMessage']) {
          validationMessage = next;
          if (visible && entered && next !== undefined && next !== '') {
            entered = false;
            afterwards(() => {
              ask(respond);
            });
          }
        },
        get visible(): boolean {
          return visible;
        },
        get disposed(): boolean {
          return disposed;
        },
        get listenerCount(): number {
          return accept.size + hide.size + changeValue.size + triggerButton.size;
        },

        onDidAccept: (listener) => accept.add(listener),
        onDidHide: (listener) => hide.add(listener),
        onDidChangeValue: (listener) => changeValue.add(listener),
        onDidTriggerButton: (listener) => triggerButton.add(listener),

        show(): void {
          if (!disposed && !visible) {
            visible = true;
            ask(respond);
          }
        },
        hide(): void {
          fireHideIfVisible();
        },
        dispose(): void {
          if (disposed) {
            return;
          }
          fireHideIfVisible();
          disposed = true;
        },

        _type(next: string): void {
          inputBox.value = next;
          changeValue.fire(next);
        },
        _accept(): void {
          accept.fire(undefined);
        },
        _hide(): void {
          fireHideIfVisible();
        },
        _triggerButton(button: QuickInputButtonLike): void {
          triggerButton.fire(button);
        },
      };

      inputBoxes.push(inputBox);
      return inputBox;
    },
  };
}
