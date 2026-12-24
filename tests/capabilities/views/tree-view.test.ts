/**
 * Unit contract of the controller a declared tree view injects: what it does
 * before there is a view, while there is one, and after it has gone. The view
 * is the recording fake; what the platform does with a call belongs in the port
 * contract, and when a view is created in the application suite.
 */
import { describe, expect, it, vi } from 'vitest';

import { createTreeViewController } from '../../../src/capabilities/views/tree-view.js';
import type { TreeViewController } from '../../../src/capabilities/views/tree-view.js';
import { createFakeTreeViews } from '../../../src/testing/fakes/fake-treeview.js';
import type { FakeTreeView } from '../../../src/testing/fakes/fake-treeview.js';
import type { PlatformRegistration } from '../../../src/foundation/platform/ports.js';

const ROW = { id: 'a' };

/** Gives a controller a view, as an application does when a module binds. */
function attach(controller: TreeViewController): {
  readonly fake: FakeTreeView;
  readonly attachment: PlatformRegistration;
} {
  const treeViews = createFakeTreeViews();
  const attachment = controller.attach(
    treeViews.create(
      'sample.tree',
      { getTreeItem: () => ({ id: '', label: '' }), getChildren: () => [] },
      {}
    )
  );
  const fake = treeViews.views[0];
  if (fake === undefined) {
    throw new Error('no view was recorded');
  }
  return { fake, attachment };
}

describe('before there is a view', () => {
  it('remembers what it is told to show, field by field', () => {
    const controller = createTreeViewController();

    controller.view.patch({ description: 'first', badge: { value: 1, tooltip: 'one' } });
    // `undefined` says "leave this as it is" here too.
    controller.view.patch({ description: 'second', badge: undefined });
    const { fake } = attach(controller);

    expect([fake.description, fake.badge]).toEqual(['second', { value: 1, tooltip: 'one' }]);
  });

  it('forgets what was taken away again', () => {
    const controller = createTreeViewController();

    controller.view.patch({ message: 'Loading', badge: { value: 1, tooltip: 'one' } });
    controller.view.patch({ message: null });
    const { fake } = attach(controller);

    expect([fake.message, fake.badge?.value]).toEqual([undefined, 1]);
  });

  it('is neither visible nor selected in', () => {
    const { view } = createTreeViewController();

    expect([view.visible, view.selection]).toEqual([false, []]);
  });

  it('goes to a row, and opens, once there is one', async () => {
    const controller = createTreeViewController();

    const revealed = controller.view.reveal(ROW, { focus: true });
    const shown = controller.view.show({ preserveFocus: true });
    const { fake } = attach(controller);
    await Promise.all([revealed, shown]);

    expect(fake.revealed).toEqual([{ element: ROW, options: { focus: true } }]);
    expect(fake.shown).toEqual([{ preserveFocus: true }]);
  });

  it('settles what was waiting when there will never be one', async () => {
    const controller = createTreeViewController();
    const waiting = [controller.view.reveal(ROW), controller.view.show()];

    controller.close();

    await expect(Promise.all(waiting)).resolves.toBeDefined();
  });

  it('tells a listener that came before the view', () => {
    const controller = createTreeViewController();
    const listener = vi.fn();
    controller.view.onDidChangeSelection(listener);

    attach(controller).fake._select(ROW);

    expect(listener).toHaveBeenCalledExactlyOnceWith([ROW]);
  });
});

describe('while there is a view', () => {
  it('reads it, drives it and passes on what happens in it', () => {
    const controller = createTreeViewController();
    const { view } = controller;
    const { fake } = attach(controller);
    const seen: unknown[] = [];
    view.onDidChangeVisibility((visible) => seen.push(visible));
    view.onDidChangeSelection((selection) => seen.push(selection));
    view.onDidExpandElement((row) => seen.push(['expanded', row]));
    view.onDidCollapseElement((row) => seen.push(['collapsed', row]));

    view.patch({ title: 'Notes' });
    fake._setVisible(true);
    fake._select(ROW);
    fake._expand(ROW);
    fake._collapse(ROW);

    expect(fake.title).toBe('Notes');
    expect([view.visible, view.selection]).toEqual([true, [ROW]]);
    expect(seen).toEqual([true, [ROW], ['expanded', ROW], ['collapsed', ROW]]);
  });

  it('tells the others what happened when a listener throws', () => {
    const controller = createTreeViewController();
    const { fake } = attach(controller);
    const selected = vi.fn();
    controller.view.onDidChangeSelection(() => {
      throw new Error('no such row');
    });
    controller.view.onDidChangeSelection(selected);

    // The control stands for an event of VS Code, which logs what comes out.
    expect(() => {
      fake._select(ROW);
    }).toThrow('no such row');
    expect(selected).toHaveBeenCalledExactlyOnceWith([ROW]);
  });

  it('passes on a refusal to go to a row', async () => {
    const controller = createTreeViewController();
    const handle = createFakeTreeViews().create(
      'sample.tree',
      { getTreeItem: () => ({ id: '', label: '' }), getChildren: () => [] },
      {}
    );
    handle.reveal = () => Promise.reject(new Error('no such row'));
    controller.attach(handle);

    await expect(controller.view.reveal(ROW)).rejects.toThrow('no such row');
  });
});

describe('after the view has gone', () => {
  it('does nothing, and tells nobody', async () => {
    const controller = createTreeViewController();
    const { view } = controller;
    const { fake, attachment } = attach(controller);
    const listener = vi.fn();
    view.onDidChangeVisibility(listener);
    fake._setVisible(true);
    fake._select(ROW);
    listener.mockClear();

    attachment.dispose();
    view.patch({ title: 'Late' });
    await view.reveal(ROW);
    await view.show();
    fake._setVisible(false);

    expect([fake.title, fake.revealed, fake.shown]).toEqual([undefined, [], []]);
    expect([view.visible, view.selection]).toEqual([false, []]);
    expect(listener).not.toHaveBeenCalled();
  });
});
