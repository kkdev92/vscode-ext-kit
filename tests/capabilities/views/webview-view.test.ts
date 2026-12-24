/**
 * The controller of a declared webview view on its own: what it remembers while
 * the view has no content, what it hands to each new one, and what is left of
 * it once the application lets go.
 */
import { describe, expect, it, vi } from 'vitest';

import type { ManagedWebview } from '../../../src/capabilities/views/webview/host.js';
import { createWebviewViewController } from '../../../src/capabilities/views/webview/view.js';
import type { WebviewViewController } from '../../../src/capabilities/views/webview/view.js';
import { createEmitter } from '../../../src/foundation/internal/emitter.js';
import type {
  ViewFields,
  ViewShowOptions,
  WebviewViewHandle,
  WebviewViewSurface,
} from '../../../src/foundation/platform/ports.js';
import { unhandledDuring } from '../../unhandled-rejections.js';

interface Content {
  readonly content: ManagedWebview;
  readonly told: ViewFields[];
  /** The view leaves the screen, or comes back. */
  setVisible(visible: boolean): void;
  /** VS Code takes the content away. */
  end(): void;
  /** Whether the controller still listens to this content. */
  readonly watched: () => boolean;
}

/** Hands the controller a new content, as VS Code does when it asks for one. */
function fill(controller: WebviewViewController): Content {
  const visibility = createEmitter<boolean>();
  const gone = createEmitter<void>();
  const told: ViewFields[] = [];
  const content = {} as ManagedWebview;
  let visible = true;
  let live = true;
  let listeners = 0;
  const counted = (subscription: { dispose(): void }): { dispose(): void } => {
    listeners += 1;
    return {
      dispose: () => {
        listeners -= 1;
        subscription.dispose();
      },
    };
  };
  const surface = {
    get visible(): boolean {
      return live && visible;
    },
    patch: (fields: ViewFields) => {
      told.push(fields);
    },
    onDidChangeVisibility: (listener: (visible: boolean) => void) =>
      counted(visibility.event(listener)),
    onDidDispose: (listener: () => void) => counted(gone.event(() => listener())),
  } as WebviewViewSurface;
  controller.fill(surface, content);
  return {
    content,
    told,
    setVisible: (next) => {
      visible = next;
      visibility.fire(next);
    },
    end: () => {
      live = false;
      gone.fire();
    },
    watched: () => listeners > 0,
  };
}

/** A registration that records what is shown through it. */
function handleOf(shown: ViewShowOptions[]): WebviewViewHandle {
  return {
    show: (options = {}) => {
      shown.push(options);
      return Promise.resolve();
    },
    dispose: () => undefined,
  };
}

describe('the content of a declared webview view', () => {
  it('is there from when VS Code asks for it until it is taken away', () => {
    const controller = createWebviewViewController();
    const { view } = controller;
    expect([view.current, view.visible]).toEqual([undefined, false]);

    const first = fill(controller);
    expect(view.current).toBe(first.content);
    expect(view.visible).toBe(true);

    first.setVisible(false);
    expect(view.current).toBe(first.content);
    expect(view.visible).toBe(false);

    first.end();
    expect(view.current).toBeUndefined();

    const second = fill(controller);
    expect(view.current).toBe(second.content);
  });

  it('is the newer one when a view is asked for again before the older has gone', () => {
    const controller = createWebviewViewController();
    const older = fill(controller);
    const newer = fill(controller);
    const seen: boolean[] = [];
    controller.view.onDidChangeVisibility((visible) => seen.push(visible));

    older.setVisible(false);
    older.end();

    expect(controller.view.current).toBe(newer.content);
    expect(controller.view.visible).toBe(true);
    expect(seen).toEqual([]);
    expect(older.watched()).toBe(false);
  });
});

describe('what a declared webview view was told', () => {
  it('is kept until there is content, and given to each new one', () => {
    const controller = createWebviewViewController();
    const badge = { value: 2, tooltip: '2 tasks' };
    controller.view.patch({ title: 'Tasks', badge });
    controller.view.patch({ title: undefined, description: 'open' });

    const first = fill(controller);
    expect(first.told).toEqual([{ title: 'Tasks', description: 'open', badge }]);

    controller.view.patch({ badge: null });
    expect(first.told.at(-1)).toEqual({ badge: null });
    first.end();

    expect(fill(controller).told).toEqual([{ title: 'Tasks', description: 'open', badge: null }]);
  });
});

describe('whether a declared webview view is on screen', () => {
  it('is told when it changes, from the first content to the last', () => {
    const controller = createWebviewViewController();
    const seen: boolean[] = [];
    controller.view.onDidChangeVisibility((visible) => seen.push(visible));

    const first = fill(controller);
    first.setVisible(false);
    // Taken away while it was off screen, which changes nothing about that.
    first.end();
    expect(seen).toEqual([true, false]);

    fill(controller).end();
    expect(seen).toEqual([true, false, true, false]);
  });

  it('has its content, and tells the others, when a listener throws', async () => {
    const controller = createWebviewViewController();
    const failure = new Error('no such row');
    const seen: boolean[] = [];
    controller.view.onDidChangeVisibility(() => {
      throw failure;
    });
    controller.view.onDidChangeVisibility((visible) => seen.push(visible));

    // Thrown from here it would be the view that failed to open.
    const unhandled = await unhandledDuring(() => {
      const { content } = fill(controller);
      expect(controller.view.current).toBe(content);
    });

    expect(seen).toEqual([true]);
    expect(unhandled).toEqual([failure]);
  });

  it('is no longer told to whoever unsubscribed', () => {
    const controller = createWebviewViewController();
    const listener = vi.fn();
    const subscription = controller.view.onDidChangeVisibility(listener);

    subscription.dispose();
    fill(controller);

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('opening a declared webview view', () => {
  it('waits until the view is registered', async () => {
    const controller = createWebviewViewController();
    const shown: ViewShowOptions[] = [];
    const opening = controller.view.show({ preserveFocus: true });
    expect(shown).toEqual([]);

    controller.attach(handleOf(shown));
    await opening;

    expect(shown).toEqual([{ preserveFocus: true }]);
  });

  it('settles when the view is never registered', async () => {
    const controller = createWebviewViewController();
    const opening = controller.view.show();

    controller.close();

    await expect(opening).resolves.toBeUndefined();
  });
});

describe('a declared webview view the application has let go of', () => {
  it('has no content, tells nobody and does nothing', async () => {
    const controller = createWebviewViewController();
    const shown: ViewShowOptions[] = [];
    const registration = controller.attach(handleOf(shown));
    const content = fill(controller);
    const listener = vi.fn();
    controller.view.onDidChangeVisibility(listener);
    const toldBefore = content.told.length;

    registration.dispose();

    expect([controller.view.current, controller.view.visible]).toEqual([undefined, false]);
    controller.view.patch({ title: 'Late' });
    await controller.view.show();
    content.setVisible(false);
    content.end();
    expect(content.told).toHaveLength(toldBefore);
    expect(shown).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
    expect(content.watched()).toBe(false);
  });
});
