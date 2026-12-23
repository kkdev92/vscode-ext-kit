/**
 * Pure unit suite for `FakeQuickInput._respondWith`: what a queued answer does
 * to a picker and to an input box, which input takes it, and what is said when
 * it does not fit. The inputs are opened by the code that opens them in an
 * extension (`pickOne`, `pickMany`, `inputText`, a wizard), because the answer
 * has to arrive at a moment that code can take it. How that code settles is
 * pinned by `quick-input.test.ts` and `wizard.test.ts`, with the inputs driven
 * by hand; rendering and scheduling need a real Extension Host.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  inputText,
  pickMany,
  pickOne,
  toPickItem,
  toPickSeparator,
} from '../../../src/capabilities/ui/quick-input.js';
import type { PickItem } from '../../../src/capabilities/ui/quick-input.js';
import { createWizard, inputStep, quickpickStep } from '../../../src/capabilities/ui/wizard.js';
import { createFakeQuickInput } from '../../../src/testing/fakes/fake-quick-input.js';

const branches = [
  toPickItem('refs/main', { label: 'main' }),
  toPickItem('refs/dev', { label: 'dev' }),
  toPickItem('refs/old', { label: 'old' }),
];
const [main, dev, old] = branches as [PickItem<string>, PickItem<string>, PickItem<string>];

describe('answering a picker', () => {
  it('chooses the row with the label, moving to it first', async () => {
    const ui = createFakeQuickInput();
    const highlighted = vi.fn();
    ui._respondWith('dev');

    await expect(pickOne(ui, branches, { onDidSelectItem: highlighted })).resolves.toBe(dev);
    expect(highlighted.mock.calls).toEqual([[dev]]);
  });

  it('chooses the first row a function accepts', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith((row: PickItem<string>) => row.value !== 'refs/main');

    await expect(pickOne(ui, branches)).resolves.toBe(dev);
  });

  it('ticks the rows named and unticks the rest, in the order of the list', async () => {
    const ui = createFakeQuickInput();
    const offered = [{ ...main, picked: true }, dev, old];

    ui._respondWith(['old', 'dev']);
    ui._respondWith((row: PickItem<string>) => row.value.startsWith('refs/'));
    ui._respondWith('old');
    ui._respondWith([]);

    await expect(pickMany(ui, offered)).resolves.toEqual([dev, old]);
    await expect(pickMany(ui, offered)).resolves.toEqual(offered);
    await expect(pickMany(ui, offered)).resolves.toEqual([old]);
    await expect(pickMany(ui, offered)).resolves.toEqual([]);
  });

  it('closes on undefined', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith(undefined);
    ui._respondWith(undefined);

    await expect(pickOne(ui, branches)).resolves.toBeUndefined();
    await expect(pickMany(ui, branches)).resolves.toBeUndefined();
  });

  it('waits for a list that is still loading, unless it is closed', async () => {
    const ui = createFakeQuickInput();
    const later = (): Promise<typeof branches> =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve(branches);
        }, 5);
      });
    ui._respondWith('dev');
    ui._respondWith(undefined);

    await expect(pickOne(ui, later())).resolves.toBe(dev);
    await expect(pickOne(ui, later())).resolves.toBeUndefined();
    // Closed before the list came, so it never had one.
    expect(ui.quickPicks[1]?.items).toEqual([]);
  });

  it('says which rows there are when the answer fits none', async () => {
    const ui = createFakeQuickInput();
    const offered = [toPickSeparator('Local'), main, dev] as const;
    const answered = (
      answer: Parameters<typeof ui._respondWith>[0],
      many = false
    ): Promise<unknown> => {
      ui._respondWith(answer);
      const opts = { title: 'Switch branch' };
      return many ? pickMany(ui, offered, opts) : pickOne(ui, offered, opts);
    };

    await expect(answered('mian')).rejects.toThrow(
      '_respondWith("mian") does not fit the picker "Switch branch": it has no row "mian". Its rows are "main", "dev".'
    );
    await expect(answered(() => false)).rejects.toThrow(
      '_respondWith(a function) does not fit the picker "Switch branch": the function accepts none of its rows. Its rows are "main", "dev".'
    );
    await expect(answered(['main', 'x', 'y'], true)).rejects.toThrow('it has no row "x", "y".');
    await expect(answered(['main', 'dev'])).rejects.toThrow('it takes one row.');
    // A separator is a heading, not something to choose.
    await expect(answered('Local')).rejects.toThrow('it has no row "Local".');
  });

  it('says so when there is nothing to choose from, and names only the first of many', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('main');
    await expect(pickOne(ui, [])).rejects.toThrow(
      '_respondWith("main") does not fit the picker: it has no row "main". It is empty.'
    );

    ui._respondWith('main');
    const many = Array.from({ length: 12 }, (_unused, index) => ({
      label: `row ${String(index)}`,
    }));
    await expect(pickOne(ui, many)).rejects.toThrow('"row 9", and 2 more.');
  });

  it('reports an answer that does not fit a list that had to load', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('mian');

    await expect(pickOne(ui, Promise.resolve(branches))).rejects.toThrow('it has no row "mian".');
    expect(ui.quickPicks[0]?.visible).toBe(false);
  });
});

describe('answering an input box', () => {
  it('types the text and accepts it', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('notes');

    await expect(inputText(ui, { prompt: 'Name', value: 'untitled' })).resolves.toBe('notes');
  });

  it('closes on undefined', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith(undefined);

    await expect(inputText(ui, { prompt: 'Name' })).resolves.toBeUndefined();
  });

  it('types the next answer when the validation turns one down', async () => {
    const ui = createFakeQuickInput();
    const validate = vi.fn((value: string) =>
      Promise.resolve(value === '' ? 'Type a name' : undefined)
    );
    ui._respondWith('');
    ui._respondWith('notes');

    await expect(inputText(ui, { prompt: 'Name', validate })).resolves.toBe('notes');
    expect(ui.inputBoxes).toHaveLength(1);
    expect(validate.mock.calls).toEqual([[''], ['notes']]);
  });

  it('stays open on what was turned down when there is no other answer', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('');
    const pending = inputText(ui, {
      prompt: 'Name',
      validate: (value) => (value === '' ? 'Type a name' : undefined),
    });

    await vi.waitFor(() => {
      expect(ui.inputBoxes[0]?.validationMessage).toBe('Type a name');
    });
    expect(ui.inputBoxes[0]?.visible).toBe(true);

    ui._respondWith('notes');
    await expect(pending).resolves.toBe('notes');
  });

  it('refuses an answer that is for a picker', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith(['main']);
    ui._respondWith(() => true);

    await expect(inputText(ui, { prompt: 'Name' })).rejects.toThrow(
      '_respondWith(["main"]) does not fit the input box "Name": it takes a text.'
    );
    await expect(inputText(ui, { title: 'New note', prompt: 'Name' })).rejects.toThrow(
      '_respondWith(a function) does not fit the input box "New note": it takes a text.'
    );
  });
});

describe('which input takes an answer', () => {
  it('gives each step of a wizard its own, in order', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('dev');
    ui._respondWith('add-widgets');

    const result = await createWizard(ui)
      .step('from', quickpickStep({ items: () => branches }))
      .step('name', inputStep({ prompt: 'Branch name' }))
      .run({ title: 'Create Branch' });

    expect(result).toMatchObject({ ok: true, value: { from: 'refs/dev', name: 'add-widgets' } });
  });

  it('gives it to the input that is open, and says there and then when it does not fit', async () => {
    const ui = createFakeQuickInput();
    const pending = pickOne(ui, branches);

    expect(() => {
      ui._respondWith('mian');
    }).toThrow('it has no row "mian".');
    ui._respondWith('dev');

    await expect(pending).resolves.toBe(dev);
  });

  it('gives it to no input that has closed', async () => {
    const ui = createFakeQuickInput();
    const stop = new AbortController();
    const pending = pickOne(ui, branches, { signal: stop.signal });
    stop.abort();
    await expect(pending).resolves.toBeUndefined();

    ui._respondWith('dev');

    await expect(pickOne(ui, branches)).resolves.toBe(dev);
  });

  it('leaves an input without one to the test', async () => {
    const ui = createFakeQuickInput();
    ui._respondWith('dev');
    await pickOne(ui, branches);

    const pending = pickOne(ui, branches);
    expect(ui.quickPicks[1]?.visible).toBe(true);
    ui.quickPicks[1]?._accept([old]);

    await expect(pending).resolves.toBe(old);
  });
});
