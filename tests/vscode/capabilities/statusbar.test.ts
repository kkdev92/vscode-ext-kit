import { describe, expect, it, vi } from 'vitest';

/**
 * A stand-in for the status bar corner of `vscode`.
 *
 * Only the adapter is exercised here: plain port fields in, native item
 * properties out. The managed item's own behavior (spinner, flash, patching
 * order) is covered without a mock in tests/capabilities/ui.
 *
 * Update this suite when the status bar port gains a field or the adapter
 * starts using another nominal VS Code value.
 */
const vscodeMock = vi.hoisted(() => {
  /** Enough of `vscode.MarkdownString` for the adapter to recognise and build one. */
  class MarkdownString {
    value: string;
    constructor(value = '') {
      this.value = value;
    }
  }

  class ThemeColor {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
  }

  interface NativeItem {
    readonly id: string;
    readonly alignment: number;
    readonly priority: number | undefined;
    text: string;
    tooltip: unknown;
    command: unknown;
    backgroundColor: unknown;
    accessibilityInformation: unknown;
    shown: boolean;
    disposed: boolean;
    show(): void;
    hide(): void;
    dispose(): void;
  }
  const items: NativeItem[] = [];

  return {
    items,
    module: {
      MarkdownString,
      ThemeColor,
      StatusBarAlignment: { Left: 1, Right: 2 },
      window: {
        createStatusBarItem(id: string, alignment: number, priority?: number): NativeItem {
          const item: NativeItem = {
            id,
            alignment,
            priority,
            text: '',
            tooltip: undefined,
            command: undefined,
            backgroundColor: undefined,
            accessibilityInformation: undefined,
            shown: false,
            disposed: false,
            show(): void {
              item.shown = true;
            },
            hide(): void {
              item.shown = false;
            },
            dispose(): void {
              item.disposed = true;
            },
          };
          items.push(item);
          return item;
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeStatusBarCapability } =
  await import('../../../src/vscode/capabilities/statusbar.js');

/** Creates one item and returns the handle beside the native item behind it. */
function create(alignment: 'left' | 'right' = 'left', priority?: number) {
  vscodeMock.items.length = 0;
  const handle = createVSCodeStatusBarCapability().createItem('sample.item', alignment, priority);
  const native = vscodeMock.items[0];
  if (native === undefined) {
    throw new Error('no item was created');
  }
  return { handle, native };
}

describe('creating an item', () => {
  it('passes the id, alignment and priority onto the platform call', () => {
    const { native } = create('right', 7);

    expect(native).toMatchObject({ id: 'sample.item', alignment: 2, priority: 7 });
  });

  it('shows, hides and disposes the native item', () => {
    const { handle, native } = create();

    handle.show();
    expect(native.shown).toBe(true);
    handle.hide();
    expect(native.shown).toBe(false);
    handle.dispose();
    expect(native.disposed).toBe(true);
  });
});

describe('patching fields', () => {
  it('leaves a field it was not given alone', () => {
    const { handle, native } = create();

    handle.patch({ text: 'Ready', tooltip: 'first' });
    handle.patch({ text: 'Busy' });

    expect(native.text).toBe('Busy');
    expect(native.tooltip).toBe('first');
  });

  it('keeps a string tooltip as plain text', () => {
    const { handle, native } = create();

    handle.patch({ tooltip: 'hover' });

    expect(native.tooltip).toBe('hover');
  });

  // VS Code shows an empty tooltip for any object that is not its own
  // MarkdownString, so the port's plain `{ value }` form has to be rebuilt.
  it('hands a plain markdown tooltip to the platform as a MarkdownString', () => {
    const { handle, native } = create();

    handle.patch({ tooltip: { value: '**bold**' } });

    expect(native.tooltip).toBeInstanceOf(vscodeMock.module.MarkdownString);
    expect(native.tooltip).toMatchObject({ value: '**bold**' });
  });

  it('passes a MarkdownString tooltip through untouched', () => {
    const { handle, native } = create();
    const markdown = new vscodeMock.module.MarkdownString('`code`');

    handle.patch({ tooltip: markdown });

    expect(native.tooltip).toBe(markdown);
  });

  it('maps the background colour onto the theme colour VS Code accepts', () => {
    const { handle, native } = create();

    handle.patch({ backgroundColor: 'warning' });
    expect(native.backgroundColor).toMatchObject({ id: 'statusBarItem.warningBackground' });

    handle.patch({ backgroundColor: 'error' });
    expect(native.backgroundColor).toMatchObject({ id: 'statusBarItem.errorBackground' });
  });
});
