/**
 * Definition, preflight and Test Host coverage for a tree view declared with
 * `defineTreeView`: what its token injects and from when, what the types hold a
 * provider to, and in which order it all goes again. Rows and their provider
 * are covered with the providers; a view described in place, in the application
 * suite.
 */
import { describe, expect, it } from 'vitest';

import { BaseTreeDataProvider } from '../../../src/capabilities/views/tree.js';
import type { TreeItemData } from '../../../src/capabilities/views/tree.js';
import { defineTreeView } from '../../../src/capabilities/views/definition.js';
import type { ManagedTreeView } from '../../../src/capabilities/views/tree-view.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineCommandContract } from '../../../src/foundation/commands/contract.js';
import { PreflightError } from '../../../src/foundation/internal/errors.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { ModuleBuilder } from '../../../src/foundation/modules/definition.js';
import { serviceToken } from '../../../src/foundation/services/token.js';
import { createTestHost } from '../../../src/testing/test-host.js';
import type { CreateTestHostOptions, TestHost } from '../../../src/testing/test-host.js';
import type { FakeTreeView } from '../../../src/testing/fakes/fake-treeview.js';

interface Note extends TreeItemData {
  readonly path: string;
}

const FIRST: Note = { id: 'first', label: 'First', path: 'first.md' };

class Notes extends BaseTreeDataProvider<Note> {
  getRoots(): Note[] {
    return [FIRST];
  }
  getChildrenOf(): Note[] {
    return [];
  }
}

const NotesToken = serviceToken<Notes>('sample.notes');
const NoteList = defineTreeView<Note>({ id: 'sample.tree', showCollapseAll: true });
const ShowNote = defineCommandContract<readonly [], void>({ id: 'sample.showNote' });

function hostOf(
  declare: (module: ModuleBuilder) => void,
  options: Omit<CreateTestHostOptions, 'plan'> = {}
): TestHost {
  const module = defineModule('notes', (builder): undefined => {
    declare(builder);
    return undefined;
  });
  return createTestHost({
    ...options,
    plan: compileApplication({ name: 'sample', modules: [module] }),
  });
}

function onlyView(host: TestHost): FakeTreeView {
  const [view, ...others] = host.treeViews.views;
  if (view === undefined || others.length > 0) {
    throw new Error(`expected one view, found ${String(host.treeViews.views.length)}`);
  }
  return view;
}

describe('a declared tree view', () => {
  it('is created with its options and its provider, and driven through its token', async () => {
    const host = hostOf((module) => {
      module.services.singleton(NotesToken, () => new Notes());
      module.treeViews.add(NoteList, {
        inject: { notes: NotesToken },
        provider: ({ notes }) => notes,
      });
      module.commands.handle(ShowNote, {
        inject: { list: NoteList.token },
        execute: async (_context, _args, { list }) => {
          list.patch({ badge: { value: 1, tooltip: '1 note' } });
          await list.reveal(FIRST, { focus: true });
        },
      });
    });

    await host.start();
    try {
      const view = onlyView(host);
      expect([view.id, view.options]).toEqual(['sample.tree', { showCollapseAll: true }]);
      expect(await view.source.getChildren()).toEqual([FIRST]);

      await host.application.commands.execute(ShowNote);

      expect(view.badge).toEqual({ value: 1, tooltip: '1 note' });
      expect(view.revealed).toEqual([{ element: FIRST, options: { focus: true } }]);
    } finally {
      await host.stop();
    }
  });

  // The provider is what knows how many rows there are, so it is the likeliest
  // to want the view, and it has to exist before the view does.
  it('can be asked for by its own provider', async () => {
    class CountedNotes extends Notes {
      constructor(list: ManagedTreeView<Note>) {
        super();
        list.patch({ description: '1 note' });
      }
    }
    const host = hostOf((module) => {
      module.services.singleton(NotesToken, {
        inject: { list: NoteList.token },
        create: ({ list }) => new CountedNotes(list),
      });
      module.treeViews.add(NoteList, {
        inject: { notes: NotesToken },
        provider: ({ notes }) => notes,
      });
    });

    await host.start();
    try {
      expect(onlyView(host).description).toBe('1 note');
    } finally {
      await host.stop();
    }
  });

  it('hands the provider services to the drop handler, with the row it was dropped on', async () => {
    const dropped: unknown[] = [];
    const host = hostOf((module) => {
      module.services.singleton(NotesToken, () => new Notes());
      module.treeViews.add(NoteList, {
        inject: { notes: NotesToken },
        provider: ({ notes }) => notes,
        dragAndDrop: {
          mimeType: 'application/vnd.code.tree.sample.tree',
          onDrop: (sourceIds, target, { notes }) => {
            dropped.push(sourceIds, target?.path, notes instanceof Notes);
          },
        },
      });
    });

    await host.start();
    try {
      const { options } = onlyView(host);
      expect(options).toMatchObject({
        showCollapseAll: true,
        dragAndDrop: { mimeType: 'application/vnd.code.tree.sample.tree' },
      });

      await options.dragAndDrop?.onDrop(['second'], FIRST as never);

      expect(dropped).toEqual([['second'], 'first.md', true]);
    } finally {
      await host.stop();
    }
  });

  it('is let go of before the view, and the view before the provider', async () => {
    const order: string[] = [];
    let list: ManagedTreeView<Note> | undefined;
    class ObservedNotes extends Notes {
      override dispose(): void {
        const view = onlyView(host);
        order.push(`view ${view.disposed ? 'gone' : 'there'}`);
        order.push(`controller ${list?.visible === true ? 'attached' : 'detached'}`);
        // Work that finishes late has nothing to check first.
        list?.patch({ title: 'Late' });
        super.dispose();
      }
    }
    const host = hostOf((module) => {
      module.treeViews.add(NoteList, { provider: () => new ObservedNotes() });
      module.commands.handle(ShowNote, {
        inject: { injected: NoteList.token },
        execute: (_context, _args, { injected }) => {
          list = injected;
        },
      });
    });
    await host.start();
    await host.application.commands.execute(ShowNote);
    onlyView(host)._setVisible(true);
    expect(list?.visible).toBe(true);

    await host.stop();

    expect(order).toEqual(['view gone', 'controller detached']);
    expect(onlyView(host).title).toBeUndefined();
    expect(host.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });

  it('settles a reveal that was waiting when activation fails', async () => {
    let waiting: Promise<void> | undefined;
    const Early = serviceToken<object>('sample.early');
    const host = hostOf((module) => {
      module.services.singleton(Early, {
        inject: { list: NoteList.token },
        create: ({ list }) => {
          waiting = list.reveal(FIRST);
          throw new Error('not today');
        },
      });
      module.treeViews.add(NoteList, { inject: { early: Early }, provider: () => new Notes() });
    });

    await expect(host.start()).rejects.toThrow('not today');
    await expect(waiting).resolves.toBeUndefined();
  });

  it('lets a test put its own controller behind the token', async () => {
    const patched: unknown[] = [];
    const mine = {
      patch: (fields: unknown) => patched.push(fields),
    } as unknown as ManagedTreeView<Note>;
    const host = hostOf(
      (module) => {
        module.treeViews.add(NoteList, { provider: () => new Notes() });
        module.commands.handle(ShowNote, {
          inject: { list: NoteList.token },
          execute: (_context, _args, { list }) => {
            list.patch({ title: 'Mine' });
          },
        });
      },
      {
        configureServices: (services) => {
          services.replaceSingleton(NoteList.token, () => mine);
        },
      }
    );

    await host.start();
    await host.application.commands.execute(ShowNote);
    await host.stop();

    expect(patched).toEqual([{ title: 'Mine' }]);
  });
});

describe('what the declaration is checked for', () => {
  it('says so when it is added without a provider', () => {
    expect(() =>
      hostOf((module) => {
        module.treeViews.add(NoteList as never);
      })
    ).toThrow('Tree view "sample.tree" in module "notes" has no provider.');
  });

  it('names the parameter whose value is no provider', async () => {
    const host = hostOf((module) => {
      module.treeViews.add(NoteList, { provider: () => 42 as never });
    });

    await expect(host.start()).rejects.toThrow(
      'Tree view "sample.tree" in module "notes": provider returned a value without ' +
        'getTreeItem and getChildren.'
    );
  });

  it('reports a token that is injected and a view nobody added', () => {
    let problems: readonly unknown[] = [];
    try {
      hostOf((module) => {
        module.commands.handle(ShowNote, {
          inject: { list: NoteList.token },
          execute: () => undefined,
        });
      });
    } catch (error) {
      problems = error instanceof PreflightError ? error.problems : [];
    }

    expect(problems).toMatchObject([{ message: expect.stringContaining('treeView:sample.tree') }]);
  });

  it('is frozen, and does not follow the options it was made from', () => {
    const options = { id: 'sample.tree', showCollapseAll: true };
    const declared = defineTreeView(options);

    options.showCollapseAll = false;

    expect(declared.showCollapseAll).toBe(true);
    expect(Object.isFrozen(declared)).toBe(true);
  });
});

/** Compiled, not run: the row type has to reach every place that names a row. */
export function typesOnly(module: ModuleBuilder, list: ManagedTreeView<Note>): void {
  class Tasks extends BaseTreeDataProvider<TreeItemData & { readonly due: number }> {
    getRoots(): (TreeItemData & { readonly due: number })[] {
      return [];
    }
    getChildrenOf(): (TreeItemData & { readonly due: number })[] {
      return [];
    }
  }
  const token = serviceToken<Tasks>('sample.tasks');

  module.treeViews.add(NoteList, {
    inject: { tasks: token },
    // @ts-expect-error -- rows of another type
    provider: ({ tasks }) => tasks,
  });
  module.treeViews.add(NoteList, {
    // @ts-expect-error -- no provider at all
    provider: () => 42,
  });
  module.treeViews.add(NoteList, {
    provider: () => new Notes(),
    dragAndDrop: {
      mimeType: 'application/vnd.code.tree.sample.tree',
      onDrop: (_ids, target) => {
        // @ts-expect-error -- not a member of a row
        void target?.due;
      },
    },
  });

  // @ts-expect-error -- a row of another type
  void list.reveal({ id: 'x', label: 'X', due: 1 });
  const paths: readonly string[] = list.selection.map((note) => note.path);
  void paths;
}
