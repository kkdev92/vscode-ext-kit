/**
 * Driving a tree view after it has been created.
 *
 * A provider says what is in a tree. This is the other direction: which row to
 * go to, what the view says about itself, and what the user has selected.
 *
 * What is injected is made before the view is. A view is created when its
 * module binds, because that is when its provider can be resolved, and a
 * service may ask for the controller earlier than that — the provider itself
 * is the likeliest to. So the controller exists from the start and is given
 * the view when there is one. Until then it remembers what it was told to show.
 */
import { createEmitter } from '../../foundation/internal/emitter.js';
import type {
  PlatformRegistration,
  TreeRevealOptions,
  TreeViewFields,
  TreeViewHandle,
  ViewShowOptions,
} from '../../foundation/platform/ports.js';
import type { TreeItemData } from './tree.js';

/**
 * A tree view the extension declared with `defineTreeView`.
 *
 * The application owns the view. Once it has stopped, every method is a no-op,
 * `visible` is `false` and `selection` is empty, so work that finishes late
 * has nothing to check first.
 */
export interface ManagedTreeView<T = TreeItemData> {
  /** Whether the view is on screen and expanded. */
  readonly visible: boolean;

  /** The selected rows. */
  readonly selection: readonly T[];

  /**
   * Changes what the view says about itself. A field left out stays as it is;
   * `null` takes it away, and a title taken away goes back to the name in
   * `package.json`.
   *
   * @example
   * ```ts
   * list.patch({ description: 'filtered', badge: { value: 3, tooltip: '3 notes' } });
   * list.patch({ description: null, badge: null });
   * ```
   */
  patch(fields: TreeViewFields): void;

  /**
   * Opens the view, brings a row into sight and selects it.
   *
   * To find a row that has not been on screen yet, the platform asks the
   * provider for the row's parent, then for the parent's children. A provider
   * with nested rows therefore needs `getParentOf`; without it this rejects
   * for such a row.
   */
  reveal(row: T, options?: TreeRevealOptions): Promise<void>;

  /** Opens the view, without going to a row. */
  show(options?: ViewShowOptions): Promise<void>;

  /** Fires when the view appears or disappears. The caller owns the subscription. */
  onDidChangeVisibility(listener: (visible: boolean) => void): PlatformRegistration;

  /** Fires with the rows now selected. The caller owns the subscription. */
  onDidChangeSelection(listener: (selection: readonly T[]) => void): PlatformRegistration;

  /**
   * Fires with a row that was expanded, by the user or by a `reveal` that had
   * to open it. The caller owns the subscription.
   */
  onDidExpandElement(listener: (row: T) => void): PlatformRegistration;

  /** Fires with a row that was collapsed. The caller owns the subscription. */
  onDidCollapseElement(listener: (row: T) => void): PlatformRegistration;
}

/** The application's side of one {@link ManagedTreeView}. */
export interface TreeViewController {
  /** What is injected. */
  readonly view: ManagedTreeView<unknown>;
  /**
   * Hands over the view, once. The registration takes it back again, and is to
   * be released before the view itself.
   */
  attach(handle: TreeViewHandle): PlatformRegistration;
  /** Settles what was waiting for a view that was never created. */
  close(): void;
}

/** Creates the controller of a declared tree view. */
export function createTreeViewController(): TreeViewController {
  const visibility = createEmitter<boolean>();
  const selection = createEmitter<readonly unknown[]>();
  const expanded = createEmitter<unknown>();
  const collapsed = createEmitter<unknown>();
  let handle: TreeViewHandle | undefined;
  /** What the view was told to show before there was one. */
  let remembered: TreeViewFields = {};
  let settle!: () => void;
  /** Settles when there is a view, or when it is known that there will be none. */
  const attached = new Promise<void>((resolve) => {
    settle = resolve;
  });

  return {
    view: {
      get visible(): boolean {
        return handle?.visible ?? false;
      },
      get selection(): readonly unknown[] {
        return handle?.selection ?? [];
      },
      patch(fields): void {
        if (handle === undefined) {
          remembered = { ...remembered, ...withoutUndefined(fields) };
          return;
        }
        handle.patch(fields);
      },
      async reveal(row, options): Promise<void> {
        await attached;
        await handle?.reveal(row, options);
      },
      async show(options): Promise<void> {
        await attached;
        await handle?.show(options);
      },
      onDidChangeVisibility: (listener) => visibility.event(listener),
      onDidChangeSelection: (listener) => selection.event(listener),
      onDidExpandElement: (listener) => expanded.event(listener),
      onDidCollapseElement: (listener) => collapsed.event(listener),
    },

    attach(native): PlatformRegistration {
      const subscriptions = [
        native.onDidChangeVisibility((visible) => {
          visibility.fire(visible);
        }),
        native.onDidChangeSelection((rows) => {
          selection.fire(rows);
        }),
        native.onDidExpandElement((row) => {
          expanded.fire(row);
        }),
        native.onDidCollapseElement((row) => {
          collapsed.fire(row);
        }),
      ];
      handle = native;
      native.patch(remembered);
      settle();
      return {
        dispose(): void {
          handle = undefined;
          for (const subscription of subscriptions) {
            subscription.dispose();
          }
          for (const emitter of [visibility, selection, expanded, collapsed]) {
            emitter.dispose();
          }
        },
      };
    },

    close(): void {
      settle();
    },
  };
}

/** Drops the fields that say "leave this as it is", so they cannot undo an earlier one. */
function withoutUndefined(fields: TreeViewFields): TreeViewFields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}
