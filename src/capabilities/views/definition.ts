import { frozenCopy } from '../../foundation/internal/immutable.js';
import type { TreeViewOptionsLike } from '../../foundation/platform/ports.js';
import { serviceToken } from '../../foundation/services/token.js';
import type { ServiceMap, ServiceToken } from '../../foundation/services/token.js';
import type { ManagedTreeView } from './tree-view.js';
import type { TreeItemData } from './tree.js';

/**
 * Options for {@link defineTreeView}. `id` must be unique across the compiled
 * application; duplicate declarations fail preflight.
 */
export interface DefineTreeViewOptions {
  /** View id, matching the `views` contribution in package.json. */
  readonly id: string;
  /** Shows the button that collapses every row (default: `false`). */
  readonly showCollapseAll?: boolean;
  /** Lets several rows be selected at once (default: `false`). */
  readonly canSelectMany?: boolean;
  /**
   * Leaves the checkboxes of the rows above and below a ticked one alone
   * (default: `false`, which has the platform tick them along with it).
   */
  readonly manageCheckboxStateManually?: boolean;
}

/** A declared tree view, whose controller is injectable under `token`. */
export interface TreeViewDefinition<T = TreeItemData> extends DefineTreeViewOptions {
  /** Token the {@link ManagedTreeView} controller is registered under. */
  readonly token: ServiceToken<ManagedTreeView<T>>;
}

/**
 * Declares a tree view the extension goes on using after it has been created:
 * to select a row in it, to put a number on its icon, to hear what is selected.
 *
 * Give it the type of a row. The provider, the drop handler and the controller
 * are then all held to that type.
 *
 * A view that is only filled in needs no declaration; hand
 * `module.treeViews.add` its `id` and `resolveProvider`.
 *
 * @example
 * ```ts
 * interface Note extends TreeItemData {
 *   readonly path: string;
 * }
 * export const NoteList = defineTreeView<Note>({ id: 'sample.notes', showCollapseAll: true });
 *
 * module.treeViews.add(NoteList, {
 *   inject: { notes: Notes },
 *   provider: ({ notes }) => notes,
 * });
 *
 * module.commands.handle(ShowNote, {
 *   inject: { notes: Notes, list: NoteList.token },
 *   execute: async (_context, [id], { notes, list }) => {
 *     const note = notes.find(id);
 *     if (note !== undefined) {
 *       await list.reveal(note, { focus: true });
 *     }
 *   },
 * });
 * ```
 *
 * @group Declarations
 */
export function defineTreeView<T = TreeItemData>(
  options: DefineTreeViewOptions
): TreeViewDefinition<T> {
  return Object.freeze({
    ...frozenCopy(options),
    token: serviceToken<ManagedTreeView<T>>(`treeView:${options.id}`),
  });
}

/**
 * A module-registered tree view. The provider is resolved from the service
 * container at bind time and handed to the platform opaquely; the host owns
 * the native view and, when disposable, the provider. LIFO teardown removes
 * the native view before disposing the provider it invokes.
 */
export interface TreeViewRegistration {
  /** View id, matching the package.json `views` contribution. */
  readonly id: string;
  /** Token of the controller, for a view declared with {@link defineTreeView}. */
  readonly token?: ServiceToken<ManagedTreeView<unknown>>;
  /** Declared dependencies, resolved once at bind time. */
  readonly dependencies: ServiceMap;
  /**
   * Produces the portable `TreeDataSource`/provider for this view. The erased
   * type keeps the application plan independent of `vscode` runtime types.
   */
  readonly resolveProvider: (injected: Readonly<Record<string, unknown>>) => unknown;
  /** Static native view options. Empty when the declaration supplied a factory. */
  readonly options: TreeViewOptionsLike;
  /** Creates native view options for this activation from the provider's dependencies. */
  readonly resolveOptions?: (injected: Readonly<Record<string, unknown>>) => TreeViewOptionsLike;
  /** Module that registered this view. */
  readonly moduleId: string;
}
