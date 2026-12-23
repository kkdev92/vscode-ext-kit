/**
 * Recording implementation of the tree-view port.
 *
 * It records what the application registered, what it told each view and
 * whether the view was released, and lets a test act as the user: open the
 * view, select a row, expand one. It does not render rows or emulate drag/drop,
 * refresh scheduling or the workbench's search for a revealed row; drive the
 * vscode-free source directly or use adapter/Extension Host tests.
 */
import { createEmitter } from '../../foundation/internal/emitter.js';
import type {
  TreeDataSource,
  TreeRevealOptions,
  TreeViewCapability,
  TreeViewHandle,
  TreeViewOptionsLike,
  ViewBadge,
  ViewShowOptions,
} from '../../foundation/platform/ports.js';

/** One fake tree view registration. */
export interface FakeTreeView {
  readonly id: string;
  /**
   * The source handed to the platform, exactly as resolved.
   *
   * Drivable directly: a source is vscode-free, so a test can call
   * `getChildren`, `getTreeItem` and `reportCheckboxChange` on it without a
   * view existing at all.
   */
  readonly source: TreeDataSource<never>;
  readonly options: TreeViewOptionsLike;
  readonly disposed: boolean;
  /** The title the extension gave the view, or `undefined` while `package.json` names it. */
  readonly title: string | undefined;
  /** The text after the title, or `undefined` when there is none. */
  readonly description: string | undefined;
  /** The line above the rows, or `undefined` when there is none. */
  readonly message: string | undefined;
  /** The number on the icon, or `undefined` when there is none. */
  readonly badge: ViewBadge | undefined;
  /** Whether the user can see the view. Starts `false`; see {@link FakeTreeView._setVisible}. */
  readonly visible: boolean;
  /** The selected rows. Starts empty; see {@link FakeTreeView._select}. */
  readonly selection: readonly unknown[];
  /** Every `reveal`, in order. The rows are not selected by it here. */
  readonly revealed: readonly { readonly element: unknown; readonly options: TreeRevealOptions }[];
  /** Every `show`, in order. The view is not opened by it here. */
  readonly shown: readonly ViewShowOptions[];
  /** Acts as the user opening or closing the view. */
  _setVisible(visible: boolean): void;
  /** Acts as the user selecting rows. */
  _select(...elements: readonly unknown[]): void;
  /** Acts as the user expanding a row. */
  _expand(element: unknown): void;
  /** Acts as the user collapsing a row. */
  _collapse(element: unknown): void;
}

/** A fake tree view capability that records every view it creates. */
export interface FakeTreeViews extends TreeViewCapability {
  /** Every view created, in order, including disposed ones. */
  readonly views: readonly FakeTreeView[];
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Creates a fake tree-view registry.
 * Disposed records stay in `views` as history; inspect `disposed` for liveness.
 */
export function createFakeTreeViews(): FakeTreeViews {
  const views: FakeTreeView[] = [];

  return {
    views,
    create(
      id: string,
      source: TreeDataSource<never>,
      options: TreeViewOptionsLike
    ): TreeViewHandle {
      const visibility = createEmitter<boolean>();
      const selection = createEmitter<readonly unknown[]>();
      const expanded = createEmitter<unknown>();
      const collapsed = createEmitter<unknown>();
      const revealed: { element: unknown; options: TreeRevealOptions }[] = [];
      const shown: ViewShowOptions[] = [];
      const view: Mutable<FakeTreeView> = {
        id,
        source,
        options,
        disposed: false,
        title: undefined,
        description: undefined,
        message: undefined,
        badge: undefined,
        visible: false,
        selection: [],
        revealed,
        shown,
        _setVisible(visible): void {
          if (view.visible !== visible) {
            view.visible = visible;
            visibility.fire(visible);
          }
        },
        _select(...elements): void {
          view.selection = elements;
          selection.fire(elements);
        },
        _expand(element): void {
          expanded.fire(element);
        },
        _collapse(element): void {
          collapsed.fire(element);
        },
      };
      views.push(view);

      return {
        get visible(): boolean {
          return !view.disposed && view.visible;
        },
        get selection(): readonly unknown[] {
          return view.disposed ? [] : view.selection;
        },
        patch(fields): void {
          if (view.disposed) {
            return;
          }
          if (fields.title !== undefined) {
            view.title = fields.title ?? undefined;
          }
          if (fields.description !== undefined) {
            view.description = fields.description ?? undefined;
          }
          if (fields.message !== undefined) {
            view.message = fields.message ?? undefined;
          }
          if (fields.badge !== undefined) {
            view.badge = fields.badge ?? undefined;
          }
        },
        reveal(element, revealOptions = {}): Promise<void> {
          if (!view.disposed) {
            revealed.push({ element, options: revealOptions });
          }
          return Promise.resolve();
        },
        show(showOptions = {}): Promise<void> {
          if (!view.disposed) {
            shown.push(showOptions);
          }
          return Promise.resolve();
        },
        onDidChangeVisibility: (listener) => visibility.event(listener),
        onDidChangeSelection: (listener) => selection.event(listener),
        onDidExpandElement: (listener) => expanded.event(listener),
        onDidCollapseElement: (listener) => collapsed.event(listener),
        dispose(): void {
          view.disposed = true;
          for (const emitter of [visibility, selection, expanded, collapsed]) {
            emitter.dispose();
          }
        },
      };
    },
  };
}
