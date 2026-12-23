import { describe, expect, it, vi } from 'vitest';

import type { TreeDataSource, TreeItemLike } from '../../../src/foundation/platform/ports.js';

/**
 * A stand-in for the tree view corner of `vscode`.
 *
 * Only the adapter is exercised here — the provider logic moved to
 * tests/capabilities/views/tree.test.ts, where it needs no mock at all. What is
 * left to check is the translation: plain rows in, platform `TreeItem`s out.
 *
 * Update this suite when the tree port gains a field/event or the adapter starts
 * using another nominal VS Code value. Provider algorithms belong in the
 * vscode-free capability suite; actual workbench rendering belongs in the
 * Extension Host lane.
 */
const vscodeMock = vi.hoisted(() => {
  /** Every emitter the *adapter* constructed, in order. The view's own checkbox event does not go through this class. */
  const emitters: { readonly disposeCount: number; readonly listenerCount: number }[] = [];

  class EventEmitter<T> {
    private readonly listeners = new Set<(event: T) => void>();
    disposeCount = 0;
    constructor() {
      emitters.push(this);
    }
    get listenerCount(): number {
      return this.listeners.size;
    }
    event = (listener: (event: T) => void): { dispose(): void } => {
      this.listeners.add(listener);
      return {
        dispose: (): void => {
          this.listeners.delete(listener);
        },
      };
    };
    fire(event: T): void {
      for (const listener of [...this.listeners]) {
        listener(event);
      }
    }
    dispose(): void {
      this.disposeCount += 1;
      this.listeners.clear();
    }
  }

  /** The native view's checkbox event, kept apart from the adapter's emitters. */
  function checkboxEvent(): {
    listeners: Set<(event: unknown) => void>;
    event: (listener: (event: unknown) => void) => { dispose(): void };
    fire: (event: unknown) => void;
  } {
    const listeners = new Set<(event: unknown) => void>();
    return {
      listeners,
      event: (listener) => {
        listeners.add(listener);
        return {
          dispose: (): void => {
            listeners.delete(listener);
          },
        };
      },
      fire: (event) => {
        for (const listener of [...listeners]) {
          listener(event);
        }
      },
    };
  }

  class TreeItem {
    // `declare` rather than a field declaration: an emitted class field would
    // be defined as `undefined` at construction. This stand-in must preserve
    // the distinction between adapter omission and an explicit assignment.
    declare id?: string;
    declare description?: string | boolean;
    declare tooltip?: unknown;
    declare iconPath?: unknown;
    declare resourceUri?: unknown;
    declare checkboxState?: unknown;
    declare command?: unknown;
    declare accessibilityInformation?: unknown;
    declare contextValue?: string;
    label: unknown;
    collapsibleState?: number | undefined;
    constructor(label: unknown, collapsibleState?: number) {
      this.label = label;
      this.collapsibleState = collapsibleState;
    }
  }

  class ThemeIcon {
    readonly id: string;
    readonly color: unknown;
    constructor(id: string, color?: unknown) {
      this.id = id;
      this.color = color;
    }
  }

  class ThemeColor {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
  }

  /** Enough of `vscode.MarkdownString` for the adapter to recognise and build one. */
  class MarkdownString {
    value: string;
    constructor(value = '') {
      this.value = value;
    }
  }

  class DataTransferItem {
    readonly value: unknown;
    constructor(value: unknown) {
      this.value = value;
    }
    asString(): Promise<string> {
      return Promise.resolve(String(this.value));
    }
  }

  interface CreatedView {
    viewId: string;
    options: Record<string, unknown>;
    view: { dispose(): void; disposed: boolean };
    checkboxEmitter: ReturnType<typeof checkboxEvent>;
  }
  const createdViews: CreatedView[] = [];

  return {
    createdViews,
    emitters,
    module: {
      EventEmitter,
      TreeItem,
      ThemeIcon,
      ThemeColor,
      MarkdownString,
      DataTransferItem,
      TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
      TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
      window: {
        createTreeView(viewId: string, options: Record<string, unknown>) {
          const checkboxEmitter = checkboxEvent();
          const view = {
            onDidChangeCheckboxState: checkboxEmitter.event,
            disposed: false,
            dispose(): void {
              view.disposed = true;
            },
          };
          createdViews.push({ viewId, options, view, checkboxEmitter });
          return view;
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeTreeViewCapability } =
  await import('../../../src/vscode/capabilities/treeview.js');

interface Row {
  readonly id: string;
}

/** A minimal source: enough to drive the adapter, no provider logic involved. */
function sourceOf(
  render: (element: Row) => TreeItemLike,
  extra: Partial<TreeDataSource<Row>> = {}
): TreeDataSource<Row> {
  return {
    getTreeItem: render,
    getChildren: () => [{ id: 'a' }],
    ...extra,
  };
}

/** Creates a view and returns what the platform was handed. */
function create(source: TreeDataSource<Row>, options = {}) {
  vscodeMock.createdViews.length = 0;
  vscodeMock.emitters.length = 0;
  const registration = createVSCodeTreeViewCapability().create(
    'sample.tree',
    source as TreeDataSource<never>,
    options
  );
  const created = vscodeMock.createdViews[0];
  if (created === undefined) {
    throw new Error('no view was created');
  }
  const provider = created.options['treeDataProvider'] as {
    getTreeItem(element: Row): InstanceType<typeof vscodeMock.module.TreeItem>;
    getChildren(element?: Row): unknown;
    getParent?(element: Row): unknown;
    onDidChangeTreeData?: (listener: (element: Row | undefined) => void) => { dispose(): void };
  };
  // The change-event bridge, when the source has one. The adapter builds it
  // before it asks the platform for a view, so it is the first emitter seen.
  const emitter = vscodeMock.emitters[0];
  return { registration, created, provider, emitter };
}

describe('rendering a row', () => {
  it('carries every field onto the platform TreeItem', () => {
    const uri = { scheme: 'file', path: '/a.ts', toString: () => 'file:///a.ts' };
    const { provider } = create(
      sourceOf(() => ({
        id: 'x',
        label: 'X',
        description: 'desc',
        tooltip: 'hover',
        contextValue: 'ctx',
        collapsibleState: 2,
        checkboxState: 1,
        resourceUri: uri,
        command: { command: 'ext.run', title: 'Run', arguments: [1] },
        accessibilityInformation: { label: 'X, the first', role: 'treeitem' },
      }))
    );

    const item = provider.getTreeItem({ id: 'x' });

    expect(item).toMatchObject({
      id: 'x',
      label: 'X',
      description: 'desc',
      tooltip: 'hover',
      contextValue: 'ctx',
      collapsibleState: 2,
      checkboxState: 1,
      resourceUri: uri,
      command: { command: 'ext.run', title: 'Run', arguments: [1] },
      accessibilityInformation: { label: 'X, the first', role: 'treeitem' },
    });
  });

  it('highlights the parts of the label it was given', () => {
    const { provider } = create(
      sourceOf(() => ({
        id: 'x',
        label: 'read the readme',
        highlights: [
          [0, 4],
          [9, 13],
        ],
      }))
    );

    // VS Code takes the spans only as part of the label.
    expect(provider.getTreeItem({ id: 'x' }).label).toEqual({
      label: 'read the readme',
      highlights: [
        [0, 4],
        [9, 13],
      ],
    });
  });

  it('says only what it was given to a screen reader', () => {
    const { provider } = create(
      sourceOf(() => ({ id: 'x', label: 'X', accessibilityInformation: { label: 'Read aloud' } }))
    );

    // A role of `undefined` is not the same as none: VS Code reads the key.
    const item = provider.getTreeItem({ id: 'x' }) as { accessibilityInformation?: object };
    expect(item.accessibilityInformation).toStrictEqual({ label: 'Read aloud' });
  });

  it('leaves an absent field absent rather than setting it to undefined', () => {
    const { provider } = create(sourceOf(() => ({ id: 'x', label: 'X' })));

    const item = provider.getTreeItem({ id: 'x' });

    // Check own shape, not merely value: `item.description === undefined`
    // cannot distinguish omission from an explicit assignment.
    expect('description' in item).toBe(false);
    expect('command' in item).toBe(false);
    expect('accessibilityInformation' in item).toBe(false);
    // A plain string, and not an object that highlights nothing.
    expect(item.label).toBe('X');
  });

  it('turns a bare string icon into a ThemeIcon', () => {
    const { provider } = create(sourceOf(() => ({ id: 'x', label: 'X', icon: 'folder' })));

    expect(provider.getTreeItem({ id: 'x' }).iconPath).toBeInstanceOf(vscodeMock.module.ThemeIcon);
    expect(provider.getTreeItem({ id: 'x' }).iconPath).toMatchObject({ id: 'folder' });
  });

  it('carries an icon colour through', () => {
    const { provider } = create(
      sourceOf(() => ({ id: 'x', label: 'X', icon: { id: 'error', color: 'errorForeground' } }))
    );

    expect(provider.getTreeItem({ id: 'x' }).iconPath).toMatchObject({
      id: 'error',
      color: { id: 'errorForeground' },
    });
  });

  it('passes an image uri and a light/dark pair straight through', () => {
    const light = { scheme: 'file', path: '/l.svg', toString: () => 'file:///l.svg' };
    const dark = { scheme: 'file', path: '/d.svg', toString: () => 'file:///d.svg' };

    expect(
      create(sourceOf(() => ({ id: 'x', label: 'X', icon: { uri: light } }))).provider.getTreeItem({
        id: 'x',
      }).iconPath
    ).toBe(light);
    expect(
      create(sourceOf(() => ({ id: 'x', label: 'X', icon: { light, dark } }))).provider.getTreeItem(
        {
          id: 'x',
        }
      ).iconPath
    ).toEqual({ light, dark });
  });

  // VS Code renders a tooltip as markdown only when it is handed its own
  // MarkdownString; a string is shown as written, markup characters included.
  it('hands a plain markdown tooltip to the platform as a MarkdownString', () => {
    const { provider } = create(
      sourceOf(() => ({ id: 'x', label: 'X', tooltip: { value: '**bold**' } }))
    );

    const tooltip = provider.getTreeItem({ id: 'x' }).tooltip;

    expect(tooltip).toBeInstanceOf(vscodeMock.module.MarkdownString);
    expect(tooltip).toMatchObject({ value: '**bold**' });
  });

  it('passes a MarkdownString tooltip through untouched', () => {
    const native = new vscodeMock.module.MarkdownString('`code`');
    const { provider } = create(sourceOf(() => ({ id: 'x', label: 'X', tooltip: native })));

    expect(provider.getTreeItem({ id: 'x' }).tooltip).toBe(native);
  });
});

describe('wiring the view', () => {
  it('forwards the declared options', () => {
    const { created } = create(
      sourceOf(() => ({ id: 'x', label: 'X' })),
      {
        showCollapseAll: true,
        canSelectMany: true,
      }
    );

    expect(created.viewId).toBe('sample.tree');
    expect(created.options).toMatchObject({ showCollapseAll: true, canSelectMany: true });
  });

  it('omits getParent when the source has none, so reveal is honestly unsupported', () => {
    const withoutParent = create(sourceOf(() => ({ id: 'x', label: 'X' })));
    // Absent, not undefined: VS Code decides whether reveal is available by
    // whether the provider has the method at all.
    expect('getParent' in withoutParent.provider).toBe(false);

    const withParent = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), { getParent: () => undefined })
    );
    expect('getParent' in withParent.provider).toBe(true);
  });

  it('bridges the source change event into the platform event', () => {
    let notify: ((element: Row | undefined) => void) | undefined;
    const { provider } = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), {
        onDidChangeTreeData: (listener) => {
          notify = listener;
          return { dispose: () => undefined };
        },
      })
    );

    const seen: (Row | undefined)[] = [];
    provider.onDidChangeTreeData?.((element) => seen.push(element));
    notify?.({ id: 'a' });
    notify?.(undefined);

    expect(seen).toEqual([{ id: 'a' }, undefined]);
  });

  it('reports checkbox toggles back to the source', () => {
    const changes: unknown[] = [];
    const { created } = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), {
        reportCheckboxChange: (next) => changes.push(...next),
      })
    );

    created.checkboxEmitter.fire({
      items: [
        [{ id: 'a' }, 1],
        [{ id: 'b' }, 0],
      ],
    });

    expect(changes).toEqual([
      { element: { id: 'a' }, checked: true },
      { element: { id: 'b' }, checked: false },
    ]);
  });

  it('wires no checkbox bridge when the source does not want one', () => {
    const { created } = create(sourceOf(() => ({ id: 'x', label: 'X' })));

    // Firing must not throw, and nothing should be listening.
    expect(() => created.checkboxEmitter.fire({ items: [] })).not.toThrow();
  });

  it('builds the drag controller from the declaration', async () => {
    const dropped: { ids: readonly string[]; target: Row | undefined }[] = [];
    const { created } = create(
      sourceOf(() => ({ id: 'x', label: 'X' })),
      {
        dragAndDrop: {
          mimeType: 'application/vnd.code.tree.sample',
          onDrop: (ids: readonly string[], target: Row | undefined) => {
            dropped.push({ ids, target });
          },
        },
      }
    );

    const controller = created.options['dragAndDropController'] as {
      dropMimeTypes: string[];
      dragMimeTypes: string[];
      handleDrag(source: Row[], transfer: { set(mime: string, item: unknown): void }): void;
      handleDrop(
        target: Row | undefined,
        transfer: { get(mime: string): { asString(): Promise<string> } | undefined }
      ): Promise<void>;
    };
    expect(controller.dropMimeTypes).toEqual(['application/vnd.code.tree.sample']);

    const carried = new Map<string, unknown>();
    controller.handleDrag([{ id: 'a' }, { id: 'b' }], {
      set: (mime, item) => carried.set(mime, item),
    });
    await controller.handleDrop(
      { id: 'target' },
      {
        get: (mime) => carried.get(mime) as { asString(): Promise<string> } | undefined,
      }
    );

    // Only ids cross the drag; that is what survives its serialization.
    expect(dropped).toEqual([{ ids: ['a', 'b'], target: { id: 'target' } }]);
  });

  it('ignores a drop payload that is not a list of ids', async () => {
    // `handleDrag` writes this payload, but nothing guarantees the drop came
    // from there: the mime type is the extension's own declared string, and any
    // producer that writes it lands here. `onDrop` promises `readonly string[]`,
    // so a payload that is not one must not reach it with the types lying.
    for (const payload of ['not json', '"a string"', '42', 'null', '{"ids":["a"]}', '["a",1]']) {
      const dropped: unknown[] = [];
      const { created } = create(
        sourceOf(() => ({ id: 'x', label: 'X' })),
        {
          dragAndDrop: {
            mimeType: 'application/vnd.code.tree.sample',
            onDrop: (ids: readonly string[]) => dropped.push(ids),
          },
        }
      );
      const controller = created.options['dragAndDropController'] as {
        handleDrop(
          target: Row | undefined,
          transfer: { get(mime: string): { asString(): Promise<string> } | undefined }
        ): Promise<void>;
      };

      await expect(
        controller.handleDrop(undefined, {
          get: () => ({ asString: () => Promise.resolve(payload) }),
        })
      ).resolves.toBeUndefined();

      expect(dropped, `payload ${payload} reached onDrop`).toEqual([]);
    }
  });

  it('accepts an empty id list, which is a valid drop', async () => {
    const dropped: unknown[] = [];
    const { created } = create(
      sourceOf(() => ({ id: 'x', label: 'X' })),
      {
        dragAndDrop: {
          mimeType: 'application/vnd.code.tree.sample',
          onDrop: (ids: readonly string[]) => dropped.push(ids),
        },
      }
    );
    const controller = created.options['dragAndDropController'] as {
      handleDrop(
        target: Row | undefined,
        transfer: { get(mime: string): { asString(): Promise<string> } | undefined }
      ): Promise<void>;
    };

    await controller.handleDrop(undefined, {
      get: () => ({ asString: () => Promise.resolve('[]') }),
    });

    expect(dropped).toEqual([[]]);
  });

  it('does nothing on a drop carrying no payload for its mime type', async () => {
    const dropped: unknown[] = [];
    const { created } = create(
      sourceOf(() => ({ id: 'x', label: 'X' })),
      {
        dragAndDrop: {
          mimeType: 'application/vnd.code.tree.sample',
          onDrop: () => dropped.push(1),
        },
      }
    );
    const controller = created.options['dragAndDropController'] as {
      handleDrop(target: undefined, transfer: { get(): undefined }): Promise<void>;
    };

    await controller.handleDrop(undefined, { get: () => undefined });

    expect(dropped).toEqual([]);
  });
});

describe('disposal', () => {
  it('disposes the view and leaves the source to its owner', () => {
    const disposed: string[] = [];
    const { registration, created } = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), {
        dispose: () => disposed.push('source'),
      })
    );

    registration.dispose();

    expect(created.view.disposed).toBe(true);
    // The port makes provider disposal the caller's responsibility, and the
    // application owns the provider in the module scope. Disposing it here as
    // well made every module-declared provider go twice.
    expect(disposed).toEqual([]);
  });

  it('releases the change-event bridge once: the source subscription and the emitter', () => {
    let subscriptionDisposals = 0;
    const { registration, emitter } = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), {
        onDidChangeTreeData: () => ({
          dispose: () => {
            subscriptionDisposals += 1;
          },
        }),
      })
    );
    expect(emitter).toBeDefined();

    registration.dispose();
    // Idempotent: a second dispose must not release anything twice.
    registration.dispose();

    expect(subscriptionDisposals).toBe(1);
    expect(emitter?.disposeCount).toBe(1);
  });

  it('stops forwarding source changes once disposed', () => {
    let notify: ((element: Row | undefined) => void) | undefined;
    const { registration, provider } = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), {
        onDidChangeTreeData: (listener) => {
          notify = listener;
          // A source whose subscription does nothing on dispose, so what stops
          // the forwarding has to be the emitter being released.
          return { dispose: () => undefined };
        },
      })
    );
    const seen: (Row | undefined)[] = [];
    provider.onDidChangeTreeData?.((element) => seen.push(element));

    registration.dispose();
    notify?.({ id: 'a' });

    expect(seen).toEqual([]);
  });

  it('builds no emitter for a source without a change event', () => {
    const { registration, emitter } = create(sourceOf(() => ({ id: 'x', label: 'X' })));

    expect(emitter).toBeUndefined();
    expect(() => registration.dispose()).not.toThrow();
  });

  it('releases the checkbox bridge together with the change bridge and the view', () => {
    const { registration, created, emitter } = create(
      sourceOf(() => ({ id: 'x', label: 'X' }), {
        onDidChangeTreeData: () => ({ dispose: () => undefined }),
        reportCheckboxChange: () => undefined,
      })
    );
    expect(created.checkboxEmitter.listeners.size).toBe(1);

    registration.dispose();

    expect(created.checkboxEmitter.listeners.size).toBe(0);
    expect(created.view.disposed).toBe(true);
    expect(emitter?.disposeCount).toBe(1);
  });

  it('tolerates a source with no dispose', () => {
    const { registration } = create(sourceOf(() => ({ id: 'x', label: 'X' })));

    expect(() => registration.dispose()).not.toThrow();
  });
});
