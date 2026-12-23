/**
 * Shared contract for the fields of a status bar item and of a language status
 * item, over the fakes and the VS Code adapters: what is given is set, what is
 * left out stays, and `null` takes a field away. How a tooltip and a color
 * reach VS Code is the adapter's own suite.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  LanguageStatusItemFields,
  StatusBarItemFields,
} from '../../../src/foundation/platform/ports.js';

const vscodeMock = vi.hoisted(() => {
  /** The native items made so far: bags of whatever was assigned to them. */
  const items: Record<string, unknown>[] = [];
  const create = (): Record<string, unknown> => {
    const item: Record<string, unknown> = {};
    items.push(item);
    return item;
  };
  return {
    items,
    module: {
      MarkdownString: class {},
      ThemeColor: class {
        readonly id: string;
        constructor(id: string) {
          this.id = id;
        }
      },
      StatusBarAlignment: { Left: 1, Right: 2 },
      LanguageStatusSeverity: { Information: 0, Warning: 1, Error: 2 },
      window: { createStatusBarItem: create },
      languages: { createLanguageStatusItem: create },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeStatusBarCapability } =
  await import('../../../src/vscode/capabilities/statusbar.js');
const { createVSCodeLanguageStatusCapability } =
  await import('../../../src/vscode/capabilities/language-status.js');
const { createFakeStatusBar, createFakeLanguageStatus } =
  await import('../../../src/testing/fakes/fake-ui.js');

/** One item, and what it says now. */
interface Harness<Fields> {
  readonly patch: (fields: Fields) => void;
  readonly says: () => object;
}

function describeFields<Fields extends object>(
  name: string,
  create: () => Harness<Fields>,
  { all, kept }: { readonly all: Required<Fields>; readonly kept: readonly string[] }
): void {
  describe(name, () => {
    const names = Object.keys(all);
    const one = (field: string, value: unknown): Fields => ({ [field]: value }) as Fields;

    it('leaves a field alone that it is not given, or given as undefined', () => {
      const { patch, says } = create();
      patch(all);
      const before = { ...says() };
      expect(Object.keys(before)).toEqual(expect.arrayContaining(names));

      patch({} as Fields);
      for (const field of names) {
        patch(one(field, undefined));
      }

      expect(says()).toEqual(before);
      expect(Object.values(says())).not.toContain(undefined);
    });

    it('takes a field away for null, and no other with it', () => {
      const { patch, says } = create();
      const clearable = names.filter((field) => !kept.includes(field));
      expect(clearable.length).toBeGreaterThan(0);

      for (const field of clearable) {
        patch(all);
        const before = { ...says() };
        patch(one(field, null));
        expect(says(), field).toEqual({ ...before, [field]: undefined });
      }
    });
  });
}

const STATUS_BAR_ITEM: Required<StatusBarItemFields> = {
  text: '$(error) 2 failed',
  name: 'Tests',
  tooltip: 'See the log',
  command: 'sample.showLog',
  backgroundColor: 'error',
  accessibilityInformation: { label: 'Two tests failed' },
};
const LANGUAGE_STATUS_ITEM: Required<LanguageStatusItemFields> = {
  name: 'Linter',
  text: '3 problems',
  detail: 'run 4',
  command: { command: 'sample.showLog', title: 'Show Log' },
  severity: 'warn',
  busy: true,
  accessibilityInformation: { label: 'Three problems' },
};

/** Drops what a fake records about the item rather than of what it says. */
function fieldsOf(item: object | undefined, names: object): object {
  return Object.fromEntries(Object.entries(item ?? {}).filter(([name]) => name in names));
}

beforeEach(() => {
  vscodeMock.items.length = 0;
});

describeFields<StatusBarItemFields>(
  'FakeStatusBar',
  () => {
    const fake = createFakeStatusBar();
    const item = fake.createItem('sample.item', 'left', undefined);
    return {
      patch: (fields) => {
        item.patch(fields);
      },
      says: () => fieldsOf(fake.items[0], STATUS_BAR_ITEM),
    };
  },
  { all: STATUS_BAR_ITEM, kept: ['text'] }
);
describeFields<StatusBarItemFields>(
  'VS Code status bar adapter',
  () => {
    const item = createVSCodeStatusBarCapability().createItem('sample.item', 'left', 0);
    return {
      patch: (fields) => {
        item.patch(fields);
      },
      says: () => vscodeMock.items[0] ?? {},
    };
  },
  { all: STATUS_BAR_ITEM, kept: ['text'] }
);
describeFields<LanguageStatusItemFields>(
  'FakeLanguageStatus',
  () => {
    const fake = createFakeLanguageStatus();
    const item = fake.createItem('sample.item', 'plaintext');
    return {
      patch: (fields) => {
        item.patch(fields);
      },
      says: () => fieldsOf(fake.items[0], LANGUAGE_STATUS_ITEM),
    };
  },
  { all: LANGUAGE_STATUS_ITEM, kept: ['name', 'text', 'severity', 'busy'] }
);
describeFields<LanguageStatusItemFields>(
  'VS Code language status adapter',
  () => {
    const item = createVSCodeLanguageStatusCapability().createItem('sample.item', 'plaintext');
    return {
      patch: (fields) => {
        item.patch(fields);
      },
      says: () => vscodeMock.items[0] ?? {},
    };
  },
  { all: LANGUAGE_STATUS_ITEM, kept: ['name', 'text', 'severity', 'busy'] }
);
