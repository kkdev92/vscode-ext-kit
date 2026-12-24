/**
 * Driving a webview view after it has been declared.
 *
 * A panel is opened by the extension, so there is an object to hold on to. A
 * view is opened by the user, and VS Code makes a new object each time it asks
 * for the content: there is none until the user has opened the view, and the
 * one there is goes when the user takes the view away. So what an extension
 * holds on to is this, which is there from the start. It keeps what the view
 * was told to show, gives it to each new content, and says which content is
 * there now.
 */
import { announce, createEmitter } from '../../../foundation/internal/emitter.js';
import type {
  PlatformRegistration,
  ViewFields,
  ViewShowOptions,
  WebviewViewHandle,
  WebviewViewSurface,
} from '../../../foundation/platform/ports.js';
import { withFields } from '../fields.js';
import type { ManagedWebview } from './host.js';
import type { WebviewRpcSchema } from './rpc.js';

/** What a view's `resolve` is told about the content it is asked for. */
export interface WebviewViewResolveContext<TState = unknown> {
  /**
   * What the content last saved with `setState`, in this window or an earlier
   * one, or `undefined`. It comes from the content, so check it before use, or
   * have the `protocol` of the view do so.
   */
  readonly state: TState;
  /**
   * Aborts when the content goes away: when the user takes the view away, and
   * when the application stops. For work that is only of use to this content.
   */
  readonly signal: AbortSignal;
}

/**
 * A webview view the extension declared with `defineWebviewView`.
 *
 * VS Code asks for the content when the user first opens the view, and again
 * after the user has taken the view away and brought it back. Once the
 * application has stopped, every method is a no-op, `current` is `undefined`
 * and `visible` is `false`.
 */
export interface ManagedWebviewView<S extends WebviewRpcSchema = WebviewRpcSchema> {
  /**
   * The content that is there now, or `undefined` before the view has been
   * opened and after it has been taken away. Read it each time rather than
   * keeping it: the next content is another one.
   */
  readonly current: ManagedWebview<S> | undefined;

  /** Whether the view is on screen and expanded. */
  readonly visible: boolean;

  /**
   * Changes what the view says about itself. A field left out stays as it is;
   * `null` takes it away, and a title taken away goes back to the name in
   * `package.json`.
   *
   * What the view was told is kept, and given to each new content. VS Code
   * shows none of it before the user has opened the view for the first time.
   *
   * @example
   * ```ts
   * sidebar.patch({ description: 'filtered', badge: { value: 3, tooltip: '3 tasks' } });
   * sidebar.patch({ description: null, badge: null });
   * ```
   */
  patch(fields: ViewFields): void;

  /** Opens the view, whether or not the user has opened it before. */
  show(options?: ViewShowOptions): Promise<void>;

  /** Fires when the view appears or disappears. The caller owns the subscription. */
  onDidChangeVisibility(listener: (visible: boolean) => void): PlatformRegistration;
}

/** The application's side of one {@link ManagedWebviewView}. */
export interface WebviewViewController {
  /** What is injected. */
  readonly view: ManagedWebviewView;
  /**
   * Hands over the registration the view is opened through, once. What is
   * returned takes it back again, and lets go of the content that is there.
   */
  attach(handle: WebviewViewHandle): PlatformRegistration;
  /** Hands over the content, each time VS Code asks for one. */
  fill(surface: WebviewViewSurface, content: ManagedWebview): void;
  /** Settles what was waiting for a registration that was never made. */
  close(): void;
}

/** The content that is there, and how to let go of it. */
interface Filled {
  readonly surface: WebviewViewSurface;
  readonly content: ManagedWebview;
  release(): void;
}

/** Creates the controller of a declared webview view. */
export function createWebviewViewController(): WebviewViewController {
  const visibility = createEmitter<boolean>();
  let handle: WebviewViewHandle | undefined;
  let filled: Filled | undefined;
  /** What the view was told to show, for the next content as well as this one. */
  let told: ViewFields = {};
  /** What listeners were last told, so that they hear of changes only. */
  let reported = false;
  let settle!: () => void;
  /** Settles when the view can be opened, or when it is known that it never will be. */
  const attached = new Promise<void>((resolve) => {
    settle = resolve;
  });

  const isVisible = (): boolean => filled?.surface.visible ?? false;
  const report = (): void => {
    if (isVisible() !== reported) {
      reported = !reported;
      announce(visibility, reported);
    }
  };

  return {
    view: {
      get current(): ManagedWebview | undefined {
        return filled?.content;
      },
      get visible(): boolean {
        return isVisible();
      },
      patch(fields): void {
        told = withFields(told, fields);
        filled?.surface.patch(fields);
      },
      async show(options): Promise<void> {
        await attached;
        await handle?.show(options);
      },
      onDidChangeVisibility: (listener) => visibility.event(listener),
    },

    attach(native): PlatformRegistration {
      handle = native;
      settle();
      return {
        dispose(): void {
          handle = undefined;
          filled?.release();
          filled = undefined;
          visibility.dispose();
        },
      };
    },

    fill(surface, content): void {
      // A view that is moved may be asked for again before the content it had
      // is taken away. From then on the older one is nobody's.
      filled?.release();
      const subscriptions = [
        surface.onDidChangeVisibility(report),
        surface.onDidDispose(() => {
          filled = undefined;
          report();
        }),
      ];
      filled = {
        surface,
        content,
        release(): void {
          for (const subscription of subscriptions) {
            subscription.dispose();
          }
        },
      };
      surface.patch(told);
      report();
    },

    close(): void {
      settle();
    },
  };
}
