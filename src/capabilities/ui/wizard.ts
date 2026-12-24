/**
 * Type-accumulating multi-step input above the quick-input platform port.
 *
 * Public surface: {@link createWizard} builds an immutable chain of named
 * steps; {@link quickpickStep} and {@link inputStep} are the supported UI step
 * factories. `run()` returns typed accumulated state or an explicit cancelled
 * `Result`; callback failures reject as {@link WizardStepError}.
 *
 * Managed state: each visible step owns exactly one QuickPick/InputBox and its
 * subscriptions. Accept, hide, back, abort, and async failure all converge on a
 * single-settlement cleanup path. Going back recomputes branches and removes
 * answers that no longer belong to the active path. What the user did in a step is
 * kept until the run ends, and put back when the step is asked again.
 *
 * Ownership: the builder is inert configuration. `run()` owns each step UI
 * only until that step settles and never transfers the native handle to the
 * caller. The caller owns the returned promise and should pass its operation
 * signal so an open wizard cannot outlive the operation that started it.
 */
import { err, ok } from '../core/result.js';
import type { Result } from '../core/result.js';
import type { Logger } from '../../foundation/logging/logger.js';
import type {
  QuickInputButtonLike,
  QuickInputCapability,
  QuickPickItemLike,
  QuickPickLike,
} from '../../foundation/platform/ports.js';
import type { PickItem, PickSeparator } from './quick-input.js';
import {
  acceptValidatedInput,
  eitherSignal,
  onPickAccepted,
  openQuickSession,
  showPickItems,
} from './quick-session.js';
import type { MarkRow } from './quick-session.js';

/**
 * What a step resolved to: a value (the user accepted a choice/input), a
 * request to go back one step, or a cancellation (Escape / lost focus).
 */
export type StepOutcome<V> =
  | { readonly kind: 'value'; readonly value: V }
  | { readonly kind: 'back' }
  | { readonly kind: 'cancel' };

/** Which part of a step failed, carried on {@link WizardStepError}. */
export type WizardStepPhase = 'load' | 'validate' | 'accept' | 'branch';

/**
 * How the user left a step, so that it can be like that again when they come back
 * to it. Each kind of step keeps what it can put back under a name of its own,
 * since two branches can ask for one key in two ways.
 *
 * @internal
 */
interface StepMemory {
  /** Of an input step: its text, and the default that the box had opened with. */
  text?: { readonly entered: string; readonly offered: string };
  /** Of a pick step: its rows, and those that were chosen, ticked or highlighted. */
  rows?: { readonly listed: readonly PickRow[]; readonly chosen: readonly PickRow[] };
}

/** What each step receives when it runs. */
export interface StepRunContext<S> {
  readonly state: Readonly<S>;
  readonly title: string;
  readonly step: number | undefined;
  readonly totalSteps: number | undefined;
  readonly ignoreFocusOut: boolean;
  readonly backButton: QuickInputButtonLike | undefined;
  /** The quick-input surface the step builds its UI on. */
  readonly quickInput: QuickInputCapability;
  /** Aborting hides the step's UI and cancels the wizard. */
  readonly signal: AbortSignal | undefined;
  /** @internal Empty the first time that a step is asked. The step fills it in. */
  readonly memory?: StepMemory;
}

/**
 * A runnable wizard step, as produced by {@link quickpickStep}/{@link inputStep}.
 * Not meant to be implemented by hand — build steps with those factories.
 */
export interface StepDefinition<S, V> {
  /** @internal Executed by `wizard().run()`. */
  readonly run: (ctx: StepRunContext<S>) => Promise<StepOutcome<V>>;
}

/**
 * Error thrown by {@link WizardBuilder.run} when a step's `items`/`value`/
 * `validate` callback (or a `branch()` function) throws or rejects.
 * Cancellation — Escape, back, losing focus — never throws; only a genuinely
 * unexpected failure does. A caller therefore branches on the returned outcome
 * for "the user gave up" and catches only for "something broke", rather than
 * having to tell those two apart inside one `catch`. `error.cause` holds the
 * original error.
 *
 * The state snapshot is deliberately *not* carried: wizard state may contain
 * secrets, and an error object travels further than the wizard's caller. The
 * original `cause` may still contain callback-provided sensitive text; redact
 * it before sending the error to telemetry or a user-facing report.
 */
export class WizardStepError extends Error {
  /** The key of the step whose callback failed, or `'(branch)'`. */
  readonly atKey: string;
  /** Which part of the step failed. */
  readonly phase: WizardStepPhase;

  constructor(atKey: string, phase: WizardStepPhase, cause: unknown) {
    const causeMessage = cause instanceof Error ? cause.message : String(cause);
    super(`Wizard step "${atKey}" failed while ${phase}: ${causeMessage}`, { cause });
    this.name = 'WizardStepError';
    this.atKey = atKey;
    this.phase = phase;
  }
}

/** @internal Tags a step rejection with the phase that failed. */
class StepFailure extends Error {
  readonly phase: WizardStepPhase;
  readonly failure: unknown;

  constructor(phase: WizardStepPhase, failure: unknown) {
    super(`Step failed while ${phase}.`);
    this.name = 'StepFailure';
    this.phase = phase;
    this.failure = failure;
  }
}

/** A row as the steps compare it: `value` is missing on a separator only. */
type PickRow = QuickPickItemLike & { readonly value?: unknown };

/**
 * Looks rows up by what `keyOf` gives, and finds none for a key that several
 * share, since that says nothing about which of them is meant.
 */
function rowsBy(
  rows: readonly PickRow[],
  keyOf: (row: PickRow) => unknown
): Map<unknown, PickRow | undefined> {
  const found = new Map<unknown, PickRow | undefined>();
  for (const row of rows) {
    const key = keyOf(row);
    found.set(key, found.has(key) ? undefined : row);
  }
  return found;
}

const textOf = (row: PickRow): string => JSON.stringify([row.label, row.description, row.detail]);

/**
 * Marks the rows of a list as the user left them. A row that is new to the list is
 * marked if it says `picked`, where several can be picked.
 *
 * A row is the same as one before if it has the same value. A list that is built
 * again can make new objects of its values, so a row that reads the same will do as
 * well.
 */
function markedAsLeft(
  { listed, chosen }: NonNullable<StepMemory['rows']>,
  canPickMany: boolean
): MarkRow<PickRow> {
  const byValue = rowsBy(listed, (row) => row.value);
  const byText = rowsBy(listed, textOf);
  const wereChosen = new Set(chosen);
  return (row) => {
    const before = byValue.get(row.value) ?? byText.get(textOf(row));
    return before === undefined ? canPickMany && row.picked === true : wereChosen.has(before);
  };
}

/** Configuration accepted by {@link quickpickStep}. */
export interface QuickPickStepConfig<S, V> {
  /** Placeholder text shown in the empty filter box. */
  readonly placeholder?: string;
  /** Instructional text shown below the input box and above the items. */
  readonly prompt?: string;
  /**
   * Items to choose from. May be computed from the accumulated state of
   * previous steps, and may be asynchronous — the picker opens immediately
   * showing a busy indicator while this resolves. Rows made with
   * `toPickSeparator` group the others.
   */
  readonly items: (
    state: Readonly<S>
  ) => readonly (PickItem<V> | PickSeparator)[] | Promise<readonly (PickItem<V> | PickSeparator)[]>;
  /** Include item descriptions when filtering (default: false). */
  readonly matchOnDescription?: boolean;
  /** Include item details when filtering (default: false). */
  readonly matchOnDetail?: boolean;
  /** Allow selecting more than one item. */
  readonly canPickMany?: boolean;
}

/**
 * Builds a single-selection wizard step from a (possibly async) list of items.
 *
 * @example
 * ```ts
 * quickpickStep({
 *   items: () => [
 *     toPickItem('feature', { label: 'Feature' }),
 *     toPickItem('fix', { label: 'Bug Fix' }),
 *   ],
 * });
 * ```
 */
export function quickpickStep<S, V>(
  config: QuickPickStepConfig<S, V> & { readonly canPickMany?: false }
): StepDefinition<S, V>;
/**
 * Builds a multi-selection wizard step from a (possibly async) list of items.
 *
 * @example
 * ```ts
 * quickpickStep({
 *   canPickMany: true,
 *   items: () => [toPickItem('a', { label: 'A' }), toPickItem('b', { label: 'B' })],
 * });
 * ```
 */
export function quickpickStep<S, V>(
  config: QuickPickStepConfig<S, V> & { readonly canPickMany: true }
): StepDefinition<S, V[]>;
export function quickpickStep<S, V>(
  config: QuickPickStepConfig<S, V> & { readonly canPickMany?: boolean }
): StepDefinition<S, V | V[]> {
  const canPickMany = config.canPickMany ?? false;

  /** Keeps how the step is left. A list that has not arrived says nothing yet. */
  const remember = (
    memory: StepMemory | undefined,
    quickPick: QuickPickLike<PickRow>,
    chosen: readonly PickRow[]
  ): void => {
    if (memory !== undefined && !quickPick.busy) {
      // A copy: the extension may add to the array it gave.
      memory.rows = { listed: [...quickPick.items], chosen };
    }
  };

  return {
    run(ctx) {
      return new Promise<StepOutcome<V | V[]>>((resolve, reject) => {
        const quickPick = ctx.quickInput.createQuickPick<PickItem<V> | PickSeparator>();
        const session = openQuickSession(quickPick);
        const left = ctx.memory?.rows;
        const failLoading = (error: unknown): void => {
          session.settle(() => {
            reject(new StepFailure('load', error));
          });
        };

        quickPick.title = ctx.title;
        quickPick.step = ctx.step;
        quickPick.totalSteps = ctx.totalSteps;
        quickPick.ignoreFocusOut = ctx.ignoreFocusOut;
        quickPick.placeholder = config.placeholder;
        quickPick.prompt = config.prompt;
        quickPick.matchOnDescription = config.matchOnDescription ?? false;
        quickPick.matchOnDetail = config.matchOnDetail ?? false;
        quickPick.canSelectMany = canPickMany;
        if (ctx.backButton !== undefined) {
          quickPick.buttons = [ctx.backButton];
        }

        session.own(
          quickPick.onDidTriggerButton((button) => {
            if (button === ctx.backButton) {
              remember(
                ctx.memory,
                quickPick,
                canPickMany ? quickPick.selectedItems : quickPick.activeItems
              );
              session.settle(() => {
                resolve({ kind: 'back' });
              });
            }
          }),
          // An Enter that selected nothing leaves the step open, so it never
          // cancels the whole wizard and the steps already answered.
          onPickAccepted(
            quickPick,
            canPickMany,
            // A separator cannot be chosen, so what was chosen has a value.
            (item) => (item as PickItem<V>).value,
            (value) => {
              remember(ctx.memory, quickPick, quickPick.selectedItems);
              session.settle(() => {
                resolve({ kind: 'value', value });
              });
            }
          ),
          quickPick.onDidHide(() => {
            session.settle(() => {
              resolve({ kind: 'cancel' });
            });
          })
        );

        session.hideOn(ctx.signal);

        try {
          showPickItems(
            quickPick,
            config.items(ctx.state),
            session,
            failLoading,
            left === undefined ? undefined : markedAsLeft(left, canPickMany)
          );
        } catch (error) {
          failLoading(error);
        }
      });
    },
  };
}

/** Configuration accepted by {@link inputStep}. */
export interface InputStepConfig<S> {
  /** Instructional text shown below the input box. */
  readonly prompt?: string;
  /** Placeholder text shown when the box is empty. */
  readonly placeholder?: string;
  /** Hides typed characters. */
  readonly password?: boolean;
  /**
   * Default value, computed from the accumulated state of previous steps. When the
   * user comes back to the step, the box has the text they left in it, unless the
   * default is another one by then.
   */
  readonly value?: (state: Readonly<S>) => string;
  /**
   * The part of the text that is selected when the box opens: the index of its
   * first character and the index after its last. `undefined` is all of it, as when
   * this is left out, so that typing replaces a default.
   *
   * @example
   * ```ts
   * // Typing goes on after the default.
   * inputStep({
   *   value: () => 'feature/',
   *   valueSelection: (name) => [name.length, name.length],
   * });
   * ```
   */
  readonly valueSelection?: (
    value: string,
    state: Readonly<S>
  ) => readonly [start: number, end: number] | undefined;
  /**
   * Validation function. May be asynchronous. Live validation (as the user
   * types) is debounced by 100ms — matching the debounce VS Code applies
   * internally to `showInputBox`'s `validateInput` — so an async validator
   * isn't invoked on every keystroke. The final value is always re-validated
   * once more, without debouncing, when the user accepts.
   */
  readonly validate?: (
    value: string,
    state: Readonly<S>
  ) => string | undefined | Promise<string | undefined>;
}

/**
 * Builds a text input wizard step, with optional (possibly async) validation.
 *
 * @example
 * ```ts
 * inputStep({
 *   prompt: 'Enter branch name',
 *   validate: (v) => (/^[a-z0-9-]+$/.test(v) ? undefined : 'Lowercase letters, numbers and hyphens only'),
 * });
 * ```
 */
export function inputStep<S>(config: InputStepConfig<S>): StepDefinition<S, string> {
  return {
    run(ctx) {
      return new Promise<StepOutcome<string>>((resolve, reject) => {
        // Before the box: what one of these throws leaves no box behind.
        const offered = config.value?.(ctx.state) ?? '';
        const left = ctx.memory?.text;
        const text = left?.offered === offered ? left.entered : offered;
        const selection = config.valueSelection?.(text, ctx.state);

        const inputBox = ctx.quickInput.createInputBox();
        const session = openQuickSession(inputBox);
        const validate = config.validate;
        const remember = (entered: string): void => {
          if (ctx.memory !== undefined) {
            ctx.memory.text = { entered, offered };
          }
        };

        inputBox.title = ctx.title;
        inputBox.step = ctx.step;
        inputBox.totalSteps = ctx.totalSteps;
        inputBox.ignoreFocusOut = ctx.ignoreFocusOut;
        inputBox.prompt = config.prompt;
        inputBox.placeholder = config.placeholder;
        inputBox.password = config.password ?? false;
        inputBox.value = text;
        if (selection !== undefined) {
          inputBox.valueSelection = selection;
        }
        if (ctx.backButton !== undefined) {
          inputBox.buttons = [ctx.backButton];
        }

        acceptValidatedInput(
          inputBox,
          session,
          validate === undefined ? undefined : (value) => validate(value, ctx.state),
          (value) => {
            remember(value);
            session.settle(() => {
              resolve({ kind: 'value', value });
            });
          },
          (error) => {
            session.settle(() => {
              reject(new StepFailure('validate', error));
            });
          }
        );
        session.own(
          inputBox.onDidTriggerButton((button) => {
            if (button === ctx.backButton) {
              remember(inputBox.value);
              session.settle(() => {
                resolve({ kind: 'back' });
              });
            }
          }),
          inputBox.onDidHide(() => {
            session.settle(() => {
              resolve({ kind: 'cancel' });
            });
          })
        );

        session.hideOn(ctx.signal);

        inputBox.show();
      });
    },
  };
}

/** Options for {@link WizardBuilder.run}. */
export interface WizardRunOptions {
  /** Title shown for steps that don't set their own `opts.title`. */
  readonly title: string;
  /**
   * Show native step/total-step numbering (VS Code's own "1/3" indicator).
   * @default true
   */
  readonly showStepNumbers?: boolean;
  /**
   * Keep each step's QuickPick/InputBox open when focus moves elsewhere.
   * Defaults to `true` — without it, briefly switching windows mid-wizard
   * silently discards everything answered so far.
   * @default true
   */
  readonly ignoreFocusOut?: boolean;
  /**
   * The quick-input surface to build steps on. Required when the builder was
   * created without a default (the root `wizard()` export binds VS Code).
   */
  readonly ui?: QuickInputCapability;
  /**
   * Aborting cancels the wizard: the open step hides and `run` resolves cancelled.
   * One that `context.ask` started has the operation's own signal without this.
   */
  readonly signal?: AbortSignal;
  /** Receives step-transition debug logs. */
  readonly logger?: Logger;
}

/**
 * Type-accumulating fluent builder for multi-step wizards. Each `.step()`/
 * `.optionalStep()` call folds its value's type into the state type carried
 * by the chain, so `run()` resolves with an exact, cast-free result type —
 * `.step()` fields are required, `.optionalStep()` fields are optional
 * exactly when their `skip` predicate could make them so.
 *
 * Build steps with {@link quickpickStep}/{@link inputStep}; obtain a builder
 * with `wizard()`.
 */
export interface WizardBuilder<S> {
  /**
   * Adds a required step. `key` must not already be used by an earlier
   * step (enforced at compile time).
   */
  step<K extends string, V>(
    key: K extends keyof S ? never : K,
    def: StepDefinition<S, V>,
    opts?: { readonly title?: string }
  ): WizardBuilder<S & Record<K, V>>;

  /**
   * Adds a step that may be skipped based on the state so far — its result
   * type is optional (`key?: V`) since the wizard may complete without ever
   * asking it.
   */
  optionalStep<K extends string, V>(
    key: K extends keyof S ? never : K,
    def: StepDefinition<S, V>,
    opts: { readonly skip: (state: Partial<S>) => boolean; readonly title?: string }
  ): WizardBuilder<S & Partial<Record<K, V>>>;

  /**
   * Dynamic branching: inspects the state accumulated so far and returns the
   * builder to continue with. Unlike `skip`, this can add an entirely
   * different set of steps per branch rather than just omitting one.
   *
   * When different branches add *disjoint* keys (e.g. `featureName` vs.
   * `bugId`), TypeScript can't infer — or even check — a single `S2` from a
   * function returning a union of differently-keyed `WizardBuilder`s
   * (`WizardBuilder` is invariant in its state parameter, since
   * `step()`/`optionalStep()` also consume it contravariantly). Give `S2`
   * explicitly and cast the union through `unknown`.
   * Branches that share their key set don't need either.
   */
  branch<S2>(fn: (state: Readonly<S>) => WizardBuilder<S2>): WizardBuilder<S & S2>;

  /**
   * Runs the wizard.
   *
   * @returns `Result.ok` with the fully-typed state on completion, or
   *   `Result.err` (with `cancelled: true`) holding the step key the user
   *   cancelled at and the partial state gathered so far. Unexpected
   *   errors from step callbacks reject the promise as a
   *   {@link WizardStepError} instead of resolving — see that class.
   */
  run(options: WizardRunOptions): Promise<Result<S, { atKey: keyof S | null; state: Partial<S> }>>;
}

type UnknownState = Record<string, unknown>;
type ErasedStepDefinition = StepDefinition<UnknownState, unknown>;

interface WizardStepNode {
  readonly kind: 'step';
  readonly key: string;
  readonly def: ErasedStepDefinition;
  readonly optional: boolean;
  readonly skip?: ((state: Partial<UnknownState>) => boolean) | undefined;
  readonly title?: string | undefined;
}

interface WizardBranchNode {
  readonly kind: 'branch';
  readonly fn: (state: Readonly<UnknownState>) => WizardBuilderImpl;
}

type WizardNode = WizardStepNode | WizardBranchNode;

/**
 * Recomputes the active path from the answers retained so far. Branch and skip
 * predicates are intentionally re-evaluated after Back: an edited answer can
 * select a different path, so caching the prior sequence would preserve steps
 * that are no longer reachable.
 */
function computeActiveSequence(
  nodes: readonly WizardNode[],
  state: Readonly<UnknownState>
): WizardStepNode[] {
  const result: WizardStepNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'branch') {
      result.push(...computeActiveSequence(node.fn(state).nodes, state));
    } else if (!node.optional || !(node.skip?.(state) ?? false)) {
      result.push(node);
    }
  }
  return result;
}

class WizardBuilderImpl<S = UnknownState> implements WizardBuilder<S> {
  readonly nodes: readonly WizardNode[];
  readonly defaultUi: QuickInputCapability | undefined;
  /** Ends a run besides the signal that the run is given. */
  readonly defaultSignal: AbortSignal | undefined;

  constructor(
    nodes: readonly WizardNode[],
    defaultUi: QuickInputCapability | undefined,
    defaultSignal?: AbortSignal
  ) {
    this.nodes = nodes;
    this.defaultUi = defaultUi;
    this.defaultSignal = defaultSignal;
  }

  /** This wizard with one more step or branch. */
  private with<S2>(node: WizardNode): WizardBuilder<S2> {
    return new WizardBuilderImpl<S2>([...this.nodes, node], this.defaultUi, this.defaultSignal);
  }

  step<K extends string, V>(
    key: K extends keyof S ? never : K,
    def: StepDefinition<S, V>,
    opts?: { readonly title?: string }
  ): WizardBuilder<S & Record<K, V>> {
    const node: WizardStepNode = {
      kind: 'step',
      key: key,
      def: def as unknown as ErasedStepDefinition,
      optional: false,
      title: opts?.title,
    };
    return this.with<S & Record<K, V>>(node);
  }

  optionalStep<K extends string, V>(
    key: K extends keyof S ? never : K,
    def: StepDefinition<S, V>,
    opts: { readonly skip: (state: Partial<S>) => boolean; readonly title?: string }
  ): WizardBuilder<S & Partial<Record<K, V>>> {
    const node: WizardStepNode = {
      kind: 'step',
      key: key,
      def: def as unknown as ErasedStepDefinition,
      optional: true,
      skip: opts.skip as unknown as (state: Partial<UnknownState>) => boolean,
      title: opts.title,
    };
    return this.with<S & Partial<Record<K, V>>>(node);
  }

  branch<S2>(fn: (state: Readonly<S>) => WizardBuilder<S2>): WizardBuilder<S & S2> {
    // `WizardBuilder<S2>` is only ever implemented by `WizardBuilderImpl` —
    // `wizard()` is the sole factory — so the cast back to the concrete
    // class (to reach its `.nodes`) is safe as long as callers build the
    // sub-builder with the exported `wizard()`/`.step()`/etc. API.
    const node: WizardBranchNode = {
      kind: 'branch',
      fn: (state) => fn(state as Readonly<S>) as unknown as WizardBuilderImpl,
    };
    return this.with<S & S2>(node);
  }

  async run(
    options: WizardRunOptions
  ): Promise<Result<S, { atKey: keyof S | null; state: Partial<S> }>> {
    const { title, showStepNumbers = true, ignoreFocusOut = true, logger } = options;
    const signal = eitherSignal(options.signal, this.defaultSignal);
    const quickInput = options.ui ?? this.defaultUi;
    if (quickInput === undefined) {
      throw new Error(
        'This wizard has no quick-input surface: pass one via run({ ui }) ' +
          'or build it with the VS Code-bound wizard() export.'
      );
    }
    const backButton = quickInput.backButton;
    const memories = new Map<string, StepMemory>();
    const state: UnknownState = {};
    let currentIndex = 0;

    for (;;) {
      let activeSequence: WizardStepNode[];
      try {
        activeSequence = computeActiveSequence(this.nodes, { ...state });
      } catch (error) {
        throw new WizardStepError('(branch)', 'branch', error);
      }

      // Keys from a step that's no longer on the active path after going
      // `back` and changing an earlier answer (or taking a different
      // `branch()`) must not linger in the final result. Exactly the steps
      // strictly before `currentIndex` in the *current* sequence are
      // "confirmed"; everything else gets pruned every iteration.
      const keptKeys = new Set(activeSequence.slice(0, currentIndex).map((node) => node.key));
      for (const key of Object.keys(state)) {
        if (!keptKeys.has(key)) {
          delete state[key];
        }
      }

      if (currentIndex >= activeSequence.length) {
        return ok(state as S);
      }

      const node = activeSequence[currentIndex];
      /* v8 ignore next 3 -- currentIndex is bounds-checked above; guard only satisfies noUncheckedIndexedAccess */
      if (!node) {
        return ok(state as S);
      }

      if (signal?.aborted === true) {
        return err(
          { atKey: node.key as keyof S, state: { ...state } as Partial<S> },
          { cancelled: true }
        );
      }

      logger?.debug('wizard step starting', { key: node.key, index: currentIndex });

      const memory = memories.get(node.key) ?? {};
      memories.set(node.key, memory);

      let outcome: StepOutcome<unknown>;
      try {
        outcome = await node.def.run({
          state: { ...state },
          title: node.title ?? title,
          step: showStepNumbers ? currentIndex + 1 : undefined,
          totalSteps: showStepNumbers ? activeSequence.length : undefined,
          ignoreFocusOut,
          backButton: currentIndex > 0 ? backButton : undefined,
          quickInput,
          signal,
          memory,
        });
      } catch (error) {
        if (error instanceof StepFailure) {
          throw new WizardStepError(node.key, error.phase, error.failure);
        }
        throw new WizardStepError(node.key, 'accept', error);
      }

      if (outcome.kind === 'back') {
        logger?.debug('wizard step back', { key: node.key });
        currentIndex = Math.max(0, currentIndex - 1);
        continue;
      }

      if (outcome.kind === 'cancel') {
        logger?.debug('wizard cancelled', { key: node.key });
        return err(
          { atKey: node.key as keyof S, state: { ...state } as Partial<S> },
          { cancelled: true }
        );
      }

      state[node.key] = outcome.value;
      currentIndex++;
    }
  }
}

/**
 * Starts a new wizard builder on an explicit quick-input surface. The root
 * `wizard()` export binds VS Code; a test passes a fake instead.
 *
 * @example
 * ```ts
 * const result = await createWizard(ui)
 *   .step('type', quickpickStep({
 *     items: () => [
 *       toPickItem('feature', { label: 'Feature' }),
 *       toPickItem('fix', { label: 'Bug Fix' }),
 *     ],
 *   }))
 *   .step('name', inputStep({
 *     prompt: 'Enter branch name',
 *     validate: (v) => (/^[a-z0-9-]+$/.test(v) ? undefined : 'Lowercase only'),
 *   }))
 *   .optionalStep('description', inputStep({ prompt: 'Enter description' }), {
 *     skip: (s) => s.type === 'fix',
 *   })
 *   .run({ title: 'Create Branch' });
 *
 * if (result.ok) {
 *   const { type, name, description } = result.value;
 *   await openBranch(`${type}/${name}`, description);
 * }
 * ```
 */
export function createWizard(
  capability?: QuickInputCapability
): WizardBuilder<Record<never, never>> {
  return new WizardBuilderImpl<Record<never, never>>([], capability);
}

/**
 * A wizard whose runs also end when `signal` aborts. One that a test wrote itself
 * is returned as it is.
 *
 * @internal
 */
export function wizardUntil<S>(builder: WizardBuilder<S>, signal: AbortSignal): WizardBuilder<S> {
  return builder instanceof WizardBuilderImpl
    ? new WizardBuilderImpl<S>(builder.nodes, builder.defaultUi, signal)
    : builder;
}
