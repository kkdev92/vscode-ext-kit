/**
 * Managed file-watcher behavior above the minimal platform watcher port.
 *
 * Public surface: {@link createManagedFileWatcher} accepts one or more host
 * patterns and returns pause/resume, batched events, and deterministic
 * disposal. `module.fileWatchers.add` uses the same engine for declarative,
 * operation-backed handlers; {@link FileWatcherService} exposes it for patterns
 * discovered at runtime.
 *
 * Managed state: one native handle is created per pattern. Events are filtered,
 * deduplicated by URI, and delivered in bounded batches to a listener snapshot.
 * `debounceDelay` controls quiet-time delivery; `maxWait` and `maxBatchSize`
 * provide independent liveness and memory bounds.
 *
 * Ownership: construction is transactional. If any handle or subscription
 * fails, every handle already created is disposed before the error escapes.
 * After success, the returned watcher owns all native handles and timers; its
 * caller (or the declaring module/service) must dispose it.
 */
import { announce, createEmitter } from '../../foundation/internal/emitter.js';
import type {
  FileWatcherCapability,
  FileWatcherHandle,
  RelativePatternLike,
  ResourceUri,
  WatchedUri,
} from '../../foundation/platform/ports.js';
import { debounce } from '../std/timing.js';
import { compileGlobMatcher } from './glob.js';

/**
 * A single pattern entry: a plain glob string, or a relative pattern carrying
 * its own base folder (a real `vscode.RelativePattern` satisfies the shape), so
 * one watcher can span multiple workspace folders.
 */
export type WatchPattern = string | RelativePatternLike;

/** Options for creating a file watcher. */
export interface FileWatcherOptions {
  /** Glob pattern(s) to watch. */
  readonly patterns: WatchPattern | readonly WatchPattern[];
  /**
   * Base folder for any *string* pattern (combined into a relative pattern for
   * better performance). Entries that already carry a base are unaffected.
   */
  readonly workspaceFolder?: { readonly uri: ResourceUri };
  /**
   * Paths to leave out of what the host reports, in the syntax VS Code
   * documents for a glob: `*`, `?`, `**`, `{a,b}`, `[a-c]` and `[!a-c]`.
   *
   * An entry is compared with the end of the path: `*.log` is every log file,
   * and `dist/**` is a folder of that name with everything in it, wherever the
   * two are. An entry with no `*` and no `?` is text and matches anywhere in
   * the path, so `dist` also leaves out `src/distance.ts`.
   */
  readonly ignorePatterns?: readonly string[];
  /**
   * Debounce delay in milliseconds.
   *
   * @defaultValue 100
   */
  readonly debounceDelay?: number;
  /**
   * Events to watch. Also decides the native `ignore*Events` flags, so unwanted
   * event kinds never enter the pipeline at all.
   *
   * @defaultValue all three
   */
  readonly events?: readonly ('create' | 'change' | 'delete')[];
  /**
   * Once this many distinct files are pending, flush immediately instead of
   * waiting for the debounce window — bounds memory during bursts
   * (`git checkout`, `npm install`) where events outpace the window.
   *
   * Unbounded by default, and worth knowing what that means: the
   * debounce only fires once the stream goes quiet, so while events keep
   * arriving closer together than `debounceDelay` nothing is delivered and the
   * pending map keeps one entry per distinct path. A long enough burst
   * therefore delays every listener and holds memory proportional to the number
   * of paths touched. Set this, or {@link FileWatcherOptions.maxWait}, whenever
   * the watched glob can see a burst you do not control.
   *
   * @defaultValue unbounded
   */
  readonly maxBatchSize?: number;
  /**
   * Longest a pending batch may wait, in milliseconds, however busy the stream
   * stays. This is the liveness bound `debounceDelay` alone cannot give: with it
   * set, a burst that never pauses still delivers every `maxWait`.
   *
   * @defaultValue unbounded — the batch waits for the stream to go quiet
   */
  readonly maxWait?: number;
}

/** A file watcher event. */
export interface FileWatcherEvent {
  /**
   * What happened to the file inside the batch's window, after the caller's
   * event filter. Several native events for one file are folded into their net
   * effect: created and then changed is `create`, created and then deleted is
   * not reported, deleted and then created is `change`, and any other sequence
   * is its latest event.
   */
  readonly type: 'create' | 'change' | 'delete';
  /** URI reported by the host; do not assume a local `file:` scheme. */
  readonly uri: WatchedUri;
  /** Epoch milliseconds when this managed watcher accepted the event. */
  readonly timestamp: number;
}

/** A managed file watcher with debouncing and batching. */
export interface ManagedFileWatcher {
  /**
   * Registers a listener for debounced, batched events. One that throws keeps
   * the batch from no other listener, and its error ends up where VS Code logs a
   * rejection that nobody handled; report the failures you expect inside the
   * listener.
   */
  onDidChange(listener: (events: FileWatcherEvent[]) => void): { dispose(): void };
  /**
   * Pauses delivery and discards the batch building up in the debounce window.
   * Native watchers stay registered; resuming does **not** replay dropped
   * events — dispose and recreate the watcher to catch up instead.
   */
  pause(): void;
  /** Resumes delivery. */
  resume(): void;
  /** Whether the watcher is currently active. */
  readonly isWatching: boolean;
  /** Disposes every native watcher and pending timer. */
  dispose(): void;
}

// The matcher lives in ./glob.js so the fake watcher routes events through the
// exact rules the engine ignores by — see that module's header.

/**
 * Creates a managed file watcher over a capability.
 *
 * Free of any `vscode` import, so tests drive it with a fake capability and
 * `module.fileWatchers.add` builds on the same engine.
 *
 * What it guarantees: at most one event per file per batch, carrying the net
 * effect of what happened to it inside the window; debounced batch delivery in
 * which a listener that unsubscribes, or throws, makes no other be skipped; an
 * immediate flush once `maxBatchSize` distinct paths are pending; and `pause()`
 * discarding whatever had accumulated rather than replaying it later.
 *
 * The net effect follows the rule the platform's own watcher uses when it
 * merges events. A file created and then changed is a `create`: the listener
 * has not heard of it yet. A file created and then deleted is nothing. A file
 * deleted and then created is a `change` — it is there before and after, with
 * new content — and is dropped when `events` leaves `change` out. Any other
 * sequence is its latest event.
 *
 * @example
 * ```ts
 * const watcher = createManagedFileWatcher(capability, {
 *   patterns: ['**\/*.ts'],
 *   ignorePatterns: ['**\/node_modules/**'],
 *   debounceDelay: 300,
 * });
 * watcher.onDidChange((events) => index.apply(events));
 * ```
 */
export function createManagedFileWatcher(
  capability: FileWatcherCapability,
  options: FileWatcherOptions
): ManagedFileWatcher {
  const {
    patterns,
    workspaceFolder,
    ignorePatterns = [],
    debounceDelay = 100,
    events = ['create', 'change', 'delete'],
    maxBatchSize,
    maxWait,
  } = options;

  const patternList = Array.isArray(patterns)
    ? (patterns as readonly WatchPattern[])
    : [patterns as WatchPattern];
  const handles: FileWatcherHandle[] = [];
  const batches = createEmitter<FileWatcherEvent[]>();
  // Keyed by uri.toString(): repeated events for one file fold together in
  // O(1), and each file flushes with the net effect of its window.
  const pendingEvents = new Map<string, FileWatcherEvent>();
  // Which native watcher was the first to report a file of this window. VS Code
  // tells each one whose pattern matches, so patterns that overlap report every
  // event of the file again. Folding the copies makes something else of it: the
  // second `delete` of a file that came and went is a deletion. The others are
  // not heard about that file, and nothing is lost by it, because a pattern
  // goes by the path alone and the first one reports what else happens to it.
  const reporters = new Map<string, FileWatcherHandle>();
  let isPaused = false;
  let isDisposed = false;

  const ignoreCreateEvents = !events.includes('create');
  const ignoreChangeEvents = !events.includes('change');
  const ignoreDeleteEvents = !events.includes('delete');

  function flushNow(): void {
    // Not at once: a batch that is full, or has waited long enough, goes out
    // while VS Code still has to tell the other watchers of the same event.
    queueMicrotask(() => {
      reporters.clear();
    });
    if (pendingEvents.size === 0 || isPaused) {
      return;
    }
    const batch = [...pendingEvents.values()];
    pendingEvents.clear();
    // From a timer, or in the middle of the native event that filled the batch.
    announce(batches, batch);
  }

  const flushEvents = debounce(flushNow, debounceDelay, maxWait === undefined ? {} : { maxWait });

  // Compiled once: a RegExp per pattern per event would be wasteful, and the
  // dot in `*.log` must match literally.
  const ignoreMatchers = ignorePatterns.map(compileGlobMatcher);

  function shouldIgnore(uri: WatchedUri): boolean {
    const filePath = uri.fsPath;
    return ignoreMatchers.some((matches) => matches(filePath));
  }

  /**
   * Folds a new event into the one already pending for the same file, the way
   * the platform's watcher merges its own: the result is what happened to the
   * file across both, or `undefined` when that is nothing a listener asked
   * to hear about.
   */
  function foldEvent(
    pending: FileWatcherEvent['type'] | undefined,
    next: FileWatcherEvent['type']
  ): FileWatcherEvent['type'] | undefined {
    if (pending === 'create' && next === 'delete') {
      // Came and went inside one window.
      return undefined;
    }
    if (pending === 'delete' && next === 'create') {
      // Replaced: present before and after. A caller that did not ask for
      // changes sees the same set of files as before, so hears nothing.
      return ignoreChangeEvents ? undefined : 'change';
    }
    if (pending === 'create' && next === 'change') {
      // Still new to the listener; "changed" alone would hide that.
      return 'create';
    }
    return next;
  }

  function addEvent(
    reporter: FileWatcherHandle,
    type: FileWatcherEvent['type'],
    uri: WatchedUri
  ): void {
    if (isPaused || isDisposed || shouldIgnore(uri)) {
      return;
    }

    const key = uri.toString();
    if ((reporters.get(key) ?? reporter) !== reporter) {
      return;
    }
    reporters.set(key, reporter);

    const folded = foldEvent(pendingEvents.get(key)?.type, type);
    if (folded === undefined) {
      pendingEvents.delete(key);
    } else {
      pendingEvents.set(key, { type: folded, uri, timestamp: Date.now() });
    }

    if (maxBatchSize !== undefined && pendingEvents.size >= maxBatchSize) {
      // Waiting longer only risks unbounded memory growth.
      flushEvents.cancel();
      flushNow();
    } else {
      flushEvents();
    }
  }

  // Construction is a transaction. If `watch()` or `onDid*()` throws, the
  // factory never returns an owner to the caller; this block therefore has to
  // unwind every native handle it created and cancel its timer itself.
  try {
    for (const pattern of patternList) {
      // A relative pattern carries its own base; only plain strings get wrapped
      // with the given workspace folder.
      const watchPattern: string | RelativePatternLike =
        typeof pattern === 'string' && workspaceFolder !== undefined
          ? { baseUri: workspaceFolder.uri, pattern }
          : pattern;

      const handle = capability.watch(watchPattern, {
        ignoreCreateEvents,
        ignoreChangeEvents,
        ignoreDeleteEvents,
      });
      // Tracked before its subscriptions are attached: a throwing `onDid*` must
      // still leave the handle disposable.
      handles.push(handle);

      if (!ignoreCreateEvents) {
        handle.onDidCreate((uri) => {
          addEvent(handle, 'create', uri);
        });
      }
      if (!ignoreChangeEvents) {
        handle.onDidChange((uri) => {
          addEvent(handle, 'change', uri);
        });
      }
      if (!ignoreDeleteEvents) {
        handle.onDidDelete((uri) => {
          addEvent(handle, 'delete', uri);
        });
      }
    }
  } catch (error) {
    isDisposed = true;
    flushEvents.cancel();
    pendingEvents.clear();
    // Reverse order, mirroring how a scope would have unwound them.
    for (let index = handles.length - 1; index >= 0; index -= 1) {
      try {
        handles[index]?.dispose();
      } catch {
        // Already-failing construction: one bad dispose must not hide the cause.
      }
    }
    handles.length = 0;
    throw error;
  }

  return {
    onDidChange(listener: (events: FileWatcherEvent[]) => void): { dispose(): void } {
      return batches.event(listener);
    },

    pause(): void {
      isPaused = true;
      flushEvents.cancel();
      pendingEvents.clear();
      reporters.clear();
    },

    resume(): void {
      isPaused = false;
    },

    get isWatching(): boolean {
      return !isPaused && !isDisposed;
    },

    dispose(): void {
      isDisposed = true;
      // Nothing may fire after this point: an armed timer would deliver a
      // batch to listeners that have already been torn down.
      flushEvents.cancel();
      pendingEvents.clear();
      reporters.clear();
      batches.dispose();

      // Every handle gets its turn before a failure is reported: stopping at
      // the first throw would leave the native watchers after it registered
      // for good, with nothing left that could reach them.
      const owned = handles.splice(0);
      const failures: unknown[] = [];
      for (const handle of owned) {
        try {
          handle.dispose();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length === 1) {
        throw failures[0];
      }
      if (failures.length > 1) {
        throw new AggregateError(failures, 'Several file watcher handles failed to dispose.');
      }
    },
  };
}
