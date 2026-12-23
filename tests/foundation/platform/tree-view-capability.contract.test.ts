/**
 * Shared TreeViewCapability contract for the fake and the VS Code adapter: what
 * the handle of a created view does while the extension drives it. How a row is
 * translated, and how the provider and the drag controller are wired, are
 * adapter questions and belong in its own suite.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  TreeDataSource,
  TreeRevealOptions,
  TreeViewHandle,
  ViewBadge,
  ViewShowOptions,
} from '../../../src/foundation/platform/ports.js';

/**
 * A stand-in for `vscode.window.createTreeView`.
 *
 * Written out rather than shared with the fake, so that one wrong idea cannot
 * satisfy both sides. Two things it does as VS Code 1.146 does: a view starts
 * out with the title `package.json` gives it, and a disposed view goes on
 * accepting assignments.
 */
const vscodeMock = vi.hoisted(() => {
  class EventEmitter<T> {
    private readonly listeners = new Set<(event: T) => void>();
    event = (listener: (event: T) => void): { dispose(): void } => {
      this.listeners.add(listener);
      return { dispose: () => void this.listeners.delete(listener) };
    };
    fire(event: T): void {
      for (const listener of [...this.listeners]) {
        listener(event);
      }
    }
    dispose(): void {
      this.listeners.clear();
    }
  }

  function createView(): {
    title: string;
    description: string | undefined;
    message: string;
    badge: unknown;
    visible: boolean;
    selection: readonly unknown[];
    revealed: { element: unknown; options: unknown }[];
    visibility: EventEmitter<{ visible: boolean }>;
    selected: EventEmitter<{ selection: readonly unknown[] }>;
    expanded: EventEmitter<{ element: unknown }>;
    collapsed: EventEmitter<{ element: unknown }>;
    [member: string]: unknown;
  } {
    const visibility = new EventEmitter<{ visible: boolean }>();
    const selected = new EventEmitter<{ selection: readonly unknown[] }>();
    const expanded = new EventEmitter<{ element: unknown }>();
    const collapsed = new EventEmitter<{ element: unknown }>();
    const revealed: { element: unknown; options: unknown }[] = [];
    return {
      title: 'From package.json',
      description: undefined,
      message: '',
      badge: undefined,
      visible: false,
      selection: [],
      revealed,
      visibility,
      selected,
      expanded,
      collapsed,
      onDidChangeVisibility: visibility.event,
      onDidChangeSelection: selected.event,
      onDidExpandElement: expanded.event,
      onDidCollapseElement: collapsed.event,
      reveal: (element: unknown, options: unknown): Promise<void> => {
        revealed.push({ element, options });
        return Promise.resolve();
      },
      dispose: (): void => undefined,
    };
  }

  const state = { view: createView(), commands: [] as unknown[][] };
  return {
    state,
    reset(): void {
      state.view = createView();
      state.commands = [];
    },
    module: {
      EventEmitter,
      window: { createTreeView: () => state.view },
      commands: {
        executeCommand: (...call: unknown[]): Promise<void> => {
          state.commands.push(call);
          return Promise.resolve();
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeTreeViewCapability } =
  await import('../../../src/vscode/capabilities/treeview.js');
const { createFakeTreeViews } = await import('../../../src/testing/fakes/fake-treeview.js');

interface Row {
  readonly id: string;
}

const A: Row = { id: 'a' };
const B: Row = { id: 'b' };

const source: TreeDataSource<Row> = {
  getTreeItem: (row) => ({ id: row.id, label: row.id }),
  getChildren: () => [A, B],
};

/** The user's side of one implementation, and what the view shows. */
interface Harness {
  readonly handle: TreeViewHandle;
  /** `undefined` where the view says nothing, or what `package.json` says. */
  readonly says: () => {
    readonly title: string | undefined;
    readonly description: string | undefined;
    readonly message: string | undefined;
    readonly badge: ViewBadge | undefined;
  };
  readonly revealed: () => readonly {
    readonly element: unknown;
    readonly options: TreeRevealOptions;
  }[];
  readonly shown: () => readonly ViewShowOptions[];
  readonly setVisible: (visible: boolean) => void;
  readonly select: (...rows: readonly Row[]) => void;
  readonly expand: (row: Row) => void;
  readonly collapse: (row: Row) => void;
}

function describeTreeViewCapability(name: string, makeHarness: () => Harness): void {
  describe(name, () => {
    it('says what it is told, and leaves what it is not told alone', () => {
      const { handle, says } = makeHarness();

      handle.patch({
        title: 'Notes (3)',
        description: 'filtered',
        message: 'Read only',
        badge: { value: 3, tooltip: '3 notes' },
      });
      handle.patch({ description: 'all', message: undefined, badge: undefined });

      expect(says()).toEqual({
        title: 'Notes (3)',
        description: 'all',
        message: 'Read only',
        badge: { value: 3, tooltip: '3 notes' },
      });
    });

    it('takes away what is null, and goes back to the title of package.json', () => {
      const { handle, says } = makeHarness();
      handle.patch({
        title: 'Notes (3)',
        description: 'filtered',
        message: 'Read only',
        badge: { value: 3, tooltip: '3 notes' },
      });

      handle.patch({ title: null, description: null, message: null, badge: null });

      expect(says()).toEqual({
        title: undefined,
        description: undefined,
        message: undefined,
        badge: undefined,
      });
    });

    it('goes to a row with the options it is given', async () => {
      const { handle, revealed } = makeHarness();

      await handle.reveal(A);
      await handle.reveal(B, { select: false, focus: true, expand: 2 });

      expect(revealed()).toEqual([
        { element: A, options: {} },
        { element: B, options: { select: false, focus: true, expand: 2 } },
      ]);
    });

    it('opens the view, with the focus or without', async () => {
      const { handle, shown } = makeHarness();

      await handle.show();
      await handle.show({ preserveFocus: true });

      expect(shown().map((options) => options.preserveFocus ?? false)).toEqual([false, true]);
    });

    it('knows whether it is visible and what is selected, and tells who asked', () => {
      const { handle, setVisible, select } = makeHarness();
      const seen: unknown[] = [];
      handle.onDidChangeVisibility((visible) => seen.push(visible));
      handle.onDidChangeSelection((selection) => seen.push(selection));
      expect([handle.visible, handle.selection]).toEqual([false, []]);

      setVisible(true);
      select(A, B);
      expect([handle.visible, handle.selection]).toEqual([true, [A, B]]);

      setVisible(false);
      expect(seen).toEqual([true, [A, B], false]);
    });

    it('tells which row was expanded or collapsed', () => {
      const { handle, expand, collapse } = makeHarness();
      const seen: unknown[] = [];
      handle.onDidExpandElement((row) => seen.push(['expanded', row]));
      handle.onDidCollapseElement((row) => seen.push(['collapsed', row]));

      expand(A);
      collapse(B);

      expect(seen).toEqual([
        ['expanded', A],
        ['collapsed', B],
      ]);
    });

    it('stops telling whoever unsubscribed', () => {
      const { handle, setVisible, select, expand, collapse } = makeHarness();
      const listener = vi.fn();
      const subscriptions = [
        handle.onDidChangeVisibility(listener),
        handle.onDidChangeSelection(listener),
        handle.onDidExpandElement(listener),
        handle.onDidCollapseElement(listener),
      ];

      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      setVisible(true);
      select(A);
      expand(A);
      collapse(A);

      expect(listener).not.toHaveBeenCalled();
    });

    it('does nothing once it has been disposed of', async () => {
      const { handle, says, revealed, shown, setVisible, select } = makeHarness();
      setVisible(true);
      select(A);
      const before = says();

      handle.dispose();
      handle.patch({ title: 'Late', description: 'late', message: 'late' });
      await handle.reveal(A);
      await handle.show();

      expect(says()).toEqual(before);
      expect([revealed(), shown()]).toEqual([[], []]);
      expect([handle.visible, handle.selection]).toEqual([false, []]);
      expect(() => {
        handle.dispose();
      }).not.toThrow();
    });
  });
}

beforeEach(() => {
  vscodeMock.reset();
});

describeTreeViewCapability('FakeTreeViews', () => {
  const capability = createFakeTreeViews();
  const handle = capability.create('sample.tree', source as TreeDataSource<never>, {});
  const view = capability.views[0];
  if (view === undefined) {
    throw new Error('no view was recorded');
  }
  return {
    handle,
    says: () => ({
      title: view.title,
      description: view.description,
      message: view.message,
      badge: view.badge,
    }),
    revealed: () => view.revealed,
    shown: () => view.shown,
    setVisible: (visible) => {
      view._setVisible(visible);
    },
    select: (...rows) => {
      view._select(...rows);
    },
    expand: (row) => {
      view._expand(row);
    },
    collapse: (row) => {
      view._collapse(row);
    },
  };
});

describeTreeViewCapability('VS Code adapter', () => {
  const handle = createVSCodeTreeViewCapability().create(
    'sample.tree',
    source as TreeDataSource<never>,
    {}
  );
  const { view } = vscodeMock.state;
  return {
    handle,
    says: () => ({
      title: view.title === 'From package.json' ? undefined : view.title,
      // The platform shows an empty string as nothing at all.
      description: view.description || undefined,
      message: view.message || undefined,
      badge: view.badge as ViewBadge | undefined,
    }),
    revealed: () => view.revealed as { element: unknown; options: TreeRevealOptions }[],
    shown: () => vscodeMock.state.commands.map(([, options]) => options as ViewShowOptions),
    setVisible: (visible) => {
      view.visible = visible;
      view.visibility.fire({ visible });
    },
    select: (...rows) => {
      view.selection = rows;
      view.selected.fire({ selection: rows });
    },
    expand: (element) => {
      view.expanded.fire({ element });
    },
    collapse: (element) => {
      view.collapsed.fire({ element });
    },
  };
});

/** Adapter-only: how the handle's calls reach the platform. */
describe('VS Code adapter, opening a view', () => {
  it('runs the command the platform registers for the view', async () => {
    const handle = createVSCodeTreeViewCapability().create(
      'sample.tree',
      source as TreeDataSource<never>,
      {}
    );

    await handle.show({ preserveFocus: true });

    expect(vscodeMock.state.commands).toEqual([['sample.tree.focus', { preserveFocus: true }]]);
  });

  it('leaves out an option that is undefined, so the platform applies its default', async () => {
    const handle = createVSCodeTreeViewCapability().create(
      'sample.tree',
      source as TreeDataSource<never>,
      {}
    );

    await handle.reveal(A, { select: undefined, focus: true, expand: undefined });

    expect(vscodeMock.state.view.revealed).toStrictEqual([
      { element: A, options: { focus: true } },
    ]);
  });

  it('passes on the refusal of a row the platform cannot find', async () => {
    vscodeMock.state.view['reveal'] = (): Promise<void> =>
      Promise.reject(new Error('Cannot resolve tree item for element 1/nested'));
    const handle = createVSCodeTreeViewCapability().create(
      'sample.tree',
      source as TreeDataSource<never>,
      {}
    );

    await expect(handle.reveal(A)).rejects.toThrow('Cannot resolve tree item');
  });
});
