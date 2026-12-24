/**
 * What a step of a wizard looks like when the user comes back to it.
 *
 * Back takes the answers after a step out of the result, since they may not be
 * asked for any more. It does not take away what the user did: a step that is asked
 * again is as they left it, as far as it still fits the answers before it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toPickItem, toPickSeparator } from '../../../src/capabilities/ui/quick-input.js';
import type { PickItem } from '../../../src/capabilities/ui/quick-input.js';
import { createWizard, inputStep, quickpickStep } from '../../../src/capabilities/ui/wizard.js';
import { createFakeQuickInput } from '../../../src/testing/fakes/fake-quick-input.js';
import type {
  FakeInputBox,
  FakeQuickInput,
  FakeQuickPick,
} from '../../../src/testing/fakes/fake-quick-input.js';

let ui: FakeQuickInput = createFakeQuickInput();

afterEach(() => {
  ui = createFakeQuickInput();
});

/** The nth picker or input box, once the wizard has opened it. */
async function nth<T>(opened: readonly T[], count: number): Promise<T> {
  await vi.waitFor(() => {
    expect(opened).toHaveLength(count);
  });
  return opened[count - 1] as T;
}
const picker = (count: number): Promise<FakeQuickPick> => nth(ui.quickPicks, count);
const box = (count: number): Promise<FakeInputBox> => nth(ui.inputBoxes, count);

const labels = (rows: readonly { readonly label: string }[]): string[] =>
  rows.map((row) => row.label);
const row = (from: FakeQuickPick, label: string): FakeQuickPick['items'][number] => {
  const found = from.items.find((item) => item.label === label);
  if (found === undefined) {
    throw new Error(`no row ${label}`);
  }
  return found;
};
const enter = (into: FakeInputBox, text: string): void => {
  into._type(text);
  into._accept();
};
const back = (from: FakeQuickPick | FakeInputBox): void => {
  from._triggerButton(ui.backButton);
};

const kinds = (): PickItem<string>[] => [
  toPickItem('feature', { label: 'Feature' }),
  toPickItem('fix', { label: 'Fix' }),
];

describe('an input step that is asked again', () => {
  it('has the text that was entered', async () => {
    const pending = createWizard(ui)
      .step('name', inputStep({ prompt: 'Name' }))
      .step('note', inputStep({ prompt: 'Note' }))
      .run({ title: 'New' });

    enter(await box(1), 'login');
    back(await box(2));

    const again = await box(3);
    expect(again.value).toBe('login');
    again._accept();
    enter(await box(4), '');

    await expect(pending).resolves.toMatchObject({ value: { name: 'login', note: '' } });
  });

  it('has the text that was typed when Back was pressed', async () => {
    const pending = createWizard(ui)
      .step('name', inputStep({ prompt: 'Name' }))
      .step('note', inputStep({ prompt: 'Note' }))
      .run({ title: 'New' });

    enter(await box(1), 'login');
    const note = await box(2);
    note._type('half a sent');
    back(note);
    (await box(3))._accept();

    expect((await box(4)).value).toBe('half a sent');
    ui.inputBoxes[3]?._hide();
    await pending;
  });

  it('has its default again when the answers before it changed that', async () => {
    const pending = createWizard(ui)
      .step('kind', quickpickStep({ items: kinds }))
      .step('name', inputStep({ value: ({ kind }) => `${kind}/` }))
      .step('note', inputStep({}))
      .run({ title: 'New' });

    let kind = await picker(1);
    kind._accept([row(kind, 'Feature')]);
    enter(await box(1), 'feature/login');

    // Nothing before it changed: the text stands.
    back(await box(2));
    expect((await box(3)).value).toBe('feature/login');
    back(await box(3));
    kind = await picker(2);
    kind._accept([row(kind, 'Feature')]);
    expect((await box(4)).value).toBe('feature/login');

    // The kind changed, and the default with it.
    back(await box(4));
    kind = await picker(3);
    kind._accept([row(kind, 'Fix')]);
    expect((await box(5)).value).toBe('fix/');

    ui.inputBoxes[4]?._hide();
    await pending;
  });

  it('selects a part of the text it opens with', async () => {
    const asked: string[] = [];
    const pending = createWizard(ui)
      .step(
        'name',
        inputStep({
          value: () => 'feature/',
          valueSelection: (name) => {
            asked.push(name);
            return [name.length, name.length];
          },
        })
      )
      .step('note', inputStep({ valueSelection: () => undefined }))
      .run({ title: 'New' });

    expect((await box(1)).valueSelection).toEqual([8, 8]);
    enter(await box(1), 'feature/login');
    const note = await box(2);
    expect(note.valueSelection).toBeUndefined();
    back(note);

    expect((await box(3)).valueSelection).toEqual([13, 13]);
    expect(asked).toEqual(['feature/', 'feature/login']);
    ui.inputBoxes[2]?._hide();
    await pending;
  });
});

describe('a pick step that is asked again', () => {
  it('has the row highlighted that was chosen', async () => {
    const pending = createWizard(ui)
      .step('kind', quickpickStep({ items: () => [toPickSeparator('Kinds'), ...kinds()] }))
      .step('name', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    // Nothing was chosen yet, so where the highlight starts is left to VS Code.
    expect(first.activeItems).toEqual([]);
    first._accept([row(first, 'Fix')]);
    back(await box(1));

    const again = await picker(2);
    expect(labels(again.activeItems)).toEqual(['Fix']);
    // Enter takes the highlighted row.
    again._accept();
    enter(await box(2), 'x');
    await expect(pending).resolves.toMatchObject({ value: { kind: 'fix', name: 'x' } });
  });

  it('finds the row in a list that was built again', async () => {
    const issues = (): Promise<PickItem<{ id: number }>[]> =>
      Promise.resolve([
        toPickItem({ id: 1 }, { label: 'Crash', description: '#1' }),
        toPickItem({ id: 2 }, { label: 'Crash', description: '#2' }),
      ]);
    const pending = createWizard(ui)
      .step('issue', quickpickStep({ items: issues }))
      .step('name', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    await vi.waitFor(() => {
      expect(first.items).toHaveLength(2);
    });
    first._accept([first.items[1] as FakeQuickPick['items'][number]]);
    back(await box(1));

    const again = await picker(2);
    await vi.waitFor(() => {
      expect(again.activeItems).toEqual([again.items[1]]);
    });
    again._hide();
    await pending;
  });

  it('highlights nothing by itself when that row is gone', async () => {
    const offered = [...kinds()];
    const pending = createWizard(ui)
      .step('kind', quickpickStep({ items: () => offered }))
      .step('name', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    first._accept([row(first, 'Fix')]);
    offered.pop();
    back(await box(1));

    expect((await picker(2)).activeItems).toEqual([]);
    ui.quickPicks[1]?._hide();
    await pending;
  });

  it('has the rows ticked that were, and no others', async () => {
    const pending = createWizard(ui)
      .step(
        'files',
        quickpickStep({
          canPickMany: true,
          items: () => [
            toPickItem('a', { label: 'a', picked: true }),
            toPickItem('b', { label: 'b' }),
            toPickItem('c', { label: 'c', picked: true }),
          ],
        })
      )
      .step('note', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    expect(labels(first.selectedItems)).toEqual(['a', 'c']);
    first._accept([row(first, 'b'), row(first, 'c')]);
    back(await box(1));
    expect(labels((await picker(2)).selectedItems)).toEqual(['b', 'c']);

    // None at all is an answer too.
    ui.quickPicks[1]?._accept([]);
    back(await box(2));
    const third = await picker(3);
    expect(third.selectedItems).toEqual([]);
    third._hide();
    await pending;
  });

  it('ticks a row that is new to the list as the row says', async () => {
    const files = [
      toPickItem('a', { label: 'a', picked: true }),
      toPickItem('b', { label: 'b', picked: true }),
    ];
    const pending = createWizard(ui)
      .step('files', quickpickStep({ canPickMany: true, items: () => files }))
      .step('note', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    first._accept([row(first, 'b')]);
    files.push(toPickItem('c', { label: 'c', picked: true }), toPickItem('d', { label: 'd' }));
    back(await box(1));

    const again = await picker(2);
    expect(labels(again.selectedItems)).toEqual(['b', 'c']);
    again._hide();
    await pending;
  });

  it('leaves the highlight on the row that was chosen, whatever a new one says', async () => {
    const files = [toPickItem('a', { label: 'a' }), toPickItem('b', { label: 'b' })];
    const pending = createWizard(ui)
      .step('file', quickpickStep({ items: () => files }))
      .step('note', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    first._accept([row(first, 'b')]);
    files.unshift(toPickItem('c', { label: 'c', picked: true }));
    back(await box(1));

    const again = await picker(2);
    expect(labels(again.activeItems)).toEqual(['b']);
    again._hide();
    await pending;
  });

  it('tells rows apart that share a value or a text', async () => {
    const pending = createWizard(ui)
      .step(
        'files',
        quickpickStep({
          canPickMany: true,
          items: () => [
            // Neither of these has a value to tell it by.
            toPickItem(undefined, { label: 'None' }),
            toPickItem(undefined, { label: 'Other' }),
            // Nor these a text. VS Code derives it from the resource.
            toPickItem('one', { label: '' }),
            toPickItem('two', { label: '' }),
          ],
        })
      )
      .step('note', inputStep({}))
      .run({ title: 'New' });

    const first = await picker(1);
    const [, other, , two] = first.items;
    first._accept([other, two] as FakeQuickPick['items']);
    back(await box(1));

    const again = await picker(2);
    expect(again.selectedItems).toEqual([again.items[1], again.items[3]]);
    again._hide();
    await pending;
  });

  it('is as it was left when Back is pressed on it', async () => {
    const pending = createWizard(ui)
      .step('name', inputStep({}))
      .step('kind', quickpickStep({ items: kinds }))
      .run({ title: 'New' });

    enter(await box(1), 'login');
    const first = await picker(1);
    first._setActive([row(first, 'Fix')]);
    back(first);
    (await box(2))._accept();

    expect(labels((await picker(2)).activeItems)).toEqual(['Fix']);
    ui.quickPicks[1]?._hide();
    await pending;
  });

  it('forgets nothing when Back is pressed before its list has arrived', async () => {
    const lists: ((rows: PickItem<string>[]) => void)[] = [];
    const arrives = (): Promise<PickItem<string>[]> =>
      new Promise((resolve) => {
        lists.push(resolve);
      });
    const pending = createWizard(ui)
      .step('name', inputStep({}))
      .step('kind', quickpickStep({ items: arrives }))
      .step('note', inputStep({}))
      .run({ title: 'New' });

    enter(await box(1), 'login');
    const first = await picker(1);
    lists[0]?.(kinds());
    await vi.waitFor(() => {
      expect(first.busy).toBe(false);
    });
    first._accept([row(first, 'Fix')]);

    back(await box(2));
    back(await picker(2)); // Its list never came.
    (await box(3))._accept();
    const third = await picker(3);
    lists[2]?.(kinds());

    await vi.waitFor(() => {
      expect(labels(third.activeItems)).toEqual(['Fix']);
    });
    third._hide();
    await pending;
  });
});

describe('steps that come and go', () => {
  it('has the answer of an optional step when that step returns', async () => {
    const pending = createWizard(ui)
      .step('kind', quickpickStep({ items: kinds }))
      .optionalStep('issue', inputStep({}), { skip: ({ kind }) => kind !== 'fix' })
      .step('name', inputStep({}))
      .run({ title: 'New' });

    const choose = async (count: number, label: string): Promise<void> => {
      const kind = await picker(count);
      kind._accept([row(kind, label)]);
    };
    await choose(1, 'Fix');
    enter(await box(1), '42');
    back(await box(2)); // name
    back(await box(3)); // issue
    await choose(2, 'Feature');
    back(await box(4)); // name
    await choose(3, 'Fix');

    expect((await box(5)).value).toBe('42');
    // It is only shown. An answer counts once it is given again.
    ui.inputBoxes[4]?._hide();
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { atKey: 'issue', state: { kind: 'fix' } },
    });
  });

  it('asks another kind of step for the same key without the answer of the first', async () => {
    const pending = createWizard(ui)
      .step('kind', quickpickStep({ items: kinds }))
      .branch<{ target: string }>(({ kind }) =>
        kind === 'feature'
          ? createWizard(ui).step('target', inputStep({}))
          : createWizard(ui).step(
              'target',
              quickpickStep({ items: () => [toPickItem('main', { label: 'main' })] })
            )
      )
      .step('note', inputStep({}))
      .run({ title: 'New' });

    let kind = await picker(1);
    kind._accept([row(kind, 'Feature')]);
    enter(await box(1), 'main');
    back(await box(2));
    back(await box(3));
    kind = await picker(2);
    kind._accept([row(kind, 'Fix')]);

    const target = await picker(3);
    expect(target.activeItems).toEqual([]);
    target._accept([row(target, 'main')]);
    enter(await box(4), '');
    await expect(pending).resolves.toMatchObject({ value: { kind: 'fix', target: 'main' } });
  });

  it('starts each run afresh', async () => {
    const wizard = createWizard(ui).step('name', inputStep({}));
    const first = wizard.run({ title: 'New' });
    enter(await box(1), 'login');
    await first;

    const second = wizard.run({ title: 'New' });
    expect((await box(2)).value).toBe('');
    ui.inputBoxes[1]?._hide();
    await second;
  });
});
