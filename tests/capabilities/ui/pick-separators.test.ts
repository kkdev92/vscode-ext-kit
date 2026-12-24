/**
 * Lists that are grouped by separators, for the pickers and for a step of a
 * wizard: what they answer with, and what TypeScript says that is.
 *
 * A separator cannot be chosen, so it belongs in the type of the list and in no
 * answer. The forms a list is written in are gone through one by one, because
 * each of them has TypeScript infer the rows in another way.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import { createQuickInputService } from '../../../src/capabilities/ui/quick-input-service.js';
import {
  pickMany,
  pickOne,
  toPickButton,
  toPickItem,
  toPickSeparator,
} from '../../../src/capabilities/ui/quick-input.js';
import type {
  PickItem,
  PickOptions,
  PickSeparator,
} from '../../../src/capabilities/ui/quick-input.js';
import { createWizard, quickpickStep } from '../../../src/capabilities/ui/wizard.js';
import type { QuickPickItemLike } from '../../../src/foundation/platform/ports.js';
import { createFakeQuickInput } from '../../../src/testing/fakes/fake-quick-input.js';

interface Branch {
  readonly name: string;
}

const branches = [
  toPickSeparator('Local'),
  toPickItem<Branch>({ name: 'main' }, { label: 'main' }),
  toPickSeparator('Remote'),
  toPickItem<Branch>({ name: 'origin/main' }, { label: 'origin/main' }),
];

describe('a list with separators', () => {
  it('answers with the value of the row that was chosen', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('origin/main');

    const chosen = await pickOne(ui, branches);

    expect(chosen?.value.name).toBe('origin/main');
    expect(ui.quickPicks[0]?.items).toEqual(branches);
  });

  it('answers with the values of the rows that were ticked', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith(['main', 'origin/main']);

    const chosen = await pickMany(ui, branches);

    expect(chosen?.map((row) => row.value.name)).toEqual(['main', 'origin/main']);
  });

  it('answers a step of a wizard in the same way', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('main');
    ui._respondWith(['origin/main']);

    const answers = await createWizard(ui)
      .step('from', quickpickStep({ items: () => branches }))
      .step('also', quickpickStep({ canPickMany: true, items: () => Promise.resolve(branches) }))
      .run({ title: 'Merge' });

    if (!answers.ok) {
      throw new Error('the wizard was cancelled');
    }
    expectTypeOf(answers.value.from).toEqualTypeOf<Branch>();
    expectTypeOf(answers.value.also).toEqualTypeOf<Branch[]>();
    expect(answers.value).toEqual({ from: { name: 'main' }, also: [{ name: 'origin/main' }] });
  });

  it('can be replaced by another one while the picker is open', async () => {
    const ui = createFakeQuickInput();
    const refresh = toPickButton('refresh');
    const remove = toPickButton('trash');
    const removed: string[] = [];

    const pending = pickOne(ui, branches, {
      buttons: [refresh],
      onTriggerButton: (_button, picker) => {
        picker.items = [
          toPickSeparator('Now'),
          toPickItem<Branch>({ name: 'dev' }, { label: 'dev' }),
        ];
      },
      onTriggerItemButton: (_button, item, picker) => {
        removed.push(item.value.name);
        picker.items = picker.items.filter((row) => row !== item);
      },
    });
    const [picker] = ui.quickPicks;
    picker?._triggerButton(refresh);
    expect(picker?.items.map((row) => row.label)).toEqual(['Now', 'dev']);

    const [, dev] = picker?.items ?? [];
    if (picker === undefined || dev === undefined) {
      throw new Error('the picker has no second row');
    }
    picker._triggerItemButton(remove, dev);
    expect(removed).toEqual(['dev']);
    expect(picker.items.map((row) => row.label)).toEqual(['Now']);

    picker._hide();
    await expect(pending).resolves.toBeUndefined();
  });
});

describe('the type of the answer', () => {
  // Never called. What is checked is what TypeScript infers for each form.
  const ask = createQuickInputService(createFakeQuickInput());
  const asked = {
    list: () => ask.one(branches),
    literal: () => ask.one([toPickSeparator(), toPickItem(1, { label: 'One' })]),
    ticked: () => ask.many(branches),
    promised: () => ask.one(Promise.resolve(branches)),
    fromFunction: () => ask.one(readBranches()),
    explicit: () => ask.one<PickItem<Branch>>([toPickItem({ name: 'main' }, { label: 'main' })]),
    withoutSeparators: () => ask.one([toPickItem('a', { label: 'A' })]),
    ownRows: () => ask.one([toPickSeparator('Files'), file]),
    plainRows: () => ask.one(plain),
  };
  const file: { readonly label: string; readonly path: string } = { label: 'a.ts', path: '/a.ts' };
  const plain: readonly QuickPickItemLike[] = [toPickSeparator(), { label: 'A' }];
  const readBranches = async (): Promise<readonly (PickItem<Branch> | PickSeparator)[]> => {
    await Promise.resolve();
    return branches;
  };

  it('has the value of the rows, and no separator', () => {
    expectTypeOf(asked.list).returns.resolves.toEqualTypeOf<PickItem<Branch> | undefined>();
    expectTypeOf(asked.literal).returns.resolves.toEqualTypeOf<PickItem<number> | undefined>();
    expectTypeOf(asked.ticked).returns.resolves.toEqualTypeOf<PickItem<Branch>[] | undefined>();
    expectTypeOf(asked.promised).returns.resolves.toEqualTypeOf<PickItem<Branch> | undefined>();
    expectTypeOf(asked.fromFunction).returns.resolves.toEqualTypeOf<PickItem<Branch> | undefined>();
  });

  it('is what it was for a list without separators', () => {
    expectTypeOf(asked.explicit).returns.resolves.toEqualTypeOf<PickItem<Branch> | undefined>();
    expectTypeOf(asked.withoutSeparators).returns.resolves.toEqualTypeOf<
      PickItem<string> | undefined
    >();
    // Rows whose type leaves open whether they are separators keep that type.
    expectTypeOf(asked.plainRows).returns.resolves.toEqualTypeOf<QuickPickItemLike | undefined>();
  });

  it('keeps the rows an extension declares itself', () => {
    expectTypeOf(asked.ownRows).returns.resolves.toEqualTypeOf<
      { readonly label: string; readonly path: string } | undefined
    >();
  });

  it('reaches through a function that is generic in the value', () => {
    const chooseValue = async <T>(rows: readonly PickItem<T>[]): Promise<T | undefined> =>
      (await ask.one(rows))?.value;
    const chooseRow = async <T extends QuickPickItemLike>(
      rows: readonly T[]
    ): Promise<T | undefined> => await ask.one(rows);

    expectTypeOf(chooseValue<number>).returns.resolves.toEqualTypeOf<number | undefined>();
    expectTypeOf(chooseRow<PickItem<number>>).returns.resolves.toEqualTypeOf<
      PickItem<number> | undefined
    >();
  });

  it('is told to the callbacks about a row, and the list to those that replace it', () => {
    type Rows = PickItem<Branch> | PickSeparator;
    expectTypeOf<NonNullable<PickOptions<Rows>['onDidSelectItem']>>()
      .parameter(0)
      .toEqualTypeOf<PickItem<Branch>>();
    expectTypeOf<NonNullable<PickOptions<Rows>['onTriggerItemButton']>>()
      .parameter(1)
      .toEqualTypeOf<PickItem<Branch>>();
    expectTypeOf<
      Parameters<NonNullable<PickOptions<Rows>['onTriggerItemButton']>>[2]['items']
    >().toEqualTypeOf<readonly Rows[]>();
  });
});
