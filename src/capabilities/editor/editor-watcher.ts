/**
 * Batched editor and document events above the editor service.
 *
 * Public surface: the option and event types of a declared editor watcher.
 * {@link createManagedEditorWatcher} is the engine `module.editorWatchers.add`
 * runs on, and is not exported from the package: code that needs every event
 * as it happens subscribes on `EditorService`, which is also what this does.
 *
 * Managed state: one subscription per kind of event asked for, and the batch
 * building up in the quiet window. Within a batch each kind is kept once per
 * document, in the order things last happened, and a change of the active
 * editor is kept once altogether.
 *
 * Ownership: construction is transactional. If a subscription throws, the ones
 * already made are released before the error escapes. After success the
 * returned watcher owns its subscriptions and its timer, and the declaring
 * module disposes it.
 */
import { debounce } from '../std/timing.js';
import type { ActiveEditor, EditorService, OpenDocument } from './editor.js';

/** What a declared editor watcher can be told about. */
export type EditorWatcherEventType = 'active' | 'selection' | 'open' | 'change' | 'save' | 'close';

/** What a declared editor watcher collects, and how long it waits. */
export interface EditorWatcherOptions {
  /**
   * Which events to collect.
   *
   * - `'active'`: a different editor has the focus, or none has.
   * - `'selection'`: the selections of an editor moved.
   * - `'open'` and `'close'`: VS Code loaded a document or let go of one. A
   *   document whose language changes is reported as both, closed and then
   *   opened, and is not closed: check `isClosed`.
   * - `'change'`: the text of a document changed. A document that only became
   *   unsaved, or saved, is not a change here.
   * - `'save'`: a document was saved.
   */
  readonly events: readonly EditorWatcherEventType[];
  /**
   * Language ids to keep. Events for a document in any other language are
   * dropped before they count toward a batch.
   *
   * The language is read when the event happens, so a document that moves
   * from one language to another is a `'close'` to watchers of the first and
   * an `'open'` to watchers of the second.
   *
   * `'active'` is not filtered: a handler has to hear that the focus left its
   * language, not only that it arrived.
   *
   * @defaultValue every language
   */
  readonly languages?: readonly string[];
  /**
   * Quiet time before a batch is delivered, in milliseconds.
   *
   * @defaultValue 100
   */
  readonly debounceDelay?: number;
  /**
   * Longest a pending batch may wait, in milliseconds, however busy the
   * editor stays. Without it a batch waits for a pause, and typing that never
   * pauses for `debounceDelay` delivers nothing until it does.
   *
   * @defaultValue unbounded
   */
  readonly maxWait?: number;
}

/**
 * One entry of a batch handed to an editor watcher.
 *
 * `type` says which kind it is and which of `editor` and `document` it has.
 * Both are live: they read the editor and the document as they are when the
 * handler runs, which is later than when the event happened.
 *
 * A handler declared through `module.editorWatchers.add` is handed only the
 * members for the kinds it listed, so one that listed kinds about documents
 * reads `document` without asking for the `type` first.
 */
export type EditorWatcherEvent =
  | {
      readonly type: 'active';
      /** The editor that has the focus now, or undefined when none has. */
      readonly editor: ActiveEditor | undefined;
    }
  | {
      readonly type: 'selection';
      /** The editor whose selections moved. Read them from it. */
      readonly editor: ActiveEditor;
    }
  | {
      readonly type: 'open';
      /** The document VS Code loaded, or gave another language. */
      readonly document: OpenDocument;
    }
  | {
      readonly type: 'change';
      /** The document whose text changed. Read the text from it. */
      readonly document: OpenDocument;
    }
  | {
      readonly type: 'save';
      /** The document that was saved. */
      readonly document: OpenDocument;
    }
  | {
      readonly type: 'close';
      /** The document VS Code let go of, or is giving another language. */
      readonly document: OpenDocument;
    };

/**
 * The scheme of a channel showing in the Output panel.
 *
 * Such a channel is a document, every line written to it is a change, and a
 * log channel moves its selection as it grows. A handler runs as an Operation
 * and may log, so one that heard about these would be woken by its own lines
 * for as long as the channel stayed visible.
 */
const OUTPUT_SCHEME = 'output';

/**
 * Collects editor and document events into batches.
 *
 * Free of any `vscode` import, so tests drive it with the fake editor.
 *
 * What it guarantees: `deliver` is called with at least one event, once the
 * editor has been quiet for `debounceDelay` or `maxWait` has run out; within a
 * batch a document appears at most once per kind and the active editor at most
 * once; nothing is collected for a channel of the Output panel apart from
 * `'active'`; and after `dispose` nothing is delivered, including a batch that
 * was still waiting.
 *
 * @example
 * ```ts
 * const watcher = createManagedEditorWatcher(
 *   editors,
 *   { events: ['change', 'save'], languages: ['markdown'] },
 *   (events) => index.refresh(events)
 * );
 * ```
 */
export function createManagedEditorWatcher(
  editors: EditorService,
  options: EditorWatcherOptions,
  deliver: (events: readonly EditorWatcherEvent[]) => void
): { dispose(): void } {
  const { events, languages, debounceDelay = 100, maxWait } = options;
  const wanted = new Set<EditorWatcherEventType>(events);
  const subscriptions: { dispose(): unknown }[] = [];
  // In insertion order, which `collect` keeps equal to the order things last
  // happened in.
  const pending = new Map<string, EditorWatcherEvent>();
  let isDisposed = false;

  // A number per document rather than its URI: two documents can stand at one
  // URI inside a window, when one is let go of and another is loaded there,
  // and both have to reach the handler.
  const documentKeys = new WeakMap<OpenDocument, number>();
  let nextDocumentKey = 0;
  const keyOf = (document: OpenDocument): number => {
    let key = documentKeys.get(document);
    if (key === undefined) {
      key = nextDocumentKey;
      nextDocumentKey += 1;
      documentKeys.set(document, key);
    }
    return key;
  };

  function flushNow(): void {
    if (pending.size === 0) {
      return;
    }
    const batch = [...pending.values()];
    pending.clear();
    deliver(batch);
  }

  const flush = debounce(flushNow, debounceDelay, maxWait === undefined ? {} : { maxWait });

  function collect(key: string, event: EditorWatcherEvent): void {
    if (isDisposed) {
      return;
    }
    // Deleted first so that a repeat moves to the end. A batch then reads in
    // the order things last happened: a document closed after it was opened
    // comes out closed last, whichever of the two the window saw first.
    pending.delete(key);
    pending.set(key, event);
    flush();
  }

  const concerns = (document: OpenDocument): boolean =>
    document.uri.scheme !== OUTPUT_SCHEME &&
    (languages === undefined || languages.includes(document.languageId));

  const collectDocument = (
    type: 'open' | 'change' | 'save' | 'close',
    document: OpenDocument
  ): void => {
    if (concerns(document)) {
      collect(`${type} ${String(keyOf(document))}`, { type, document });
    }
  };

  // Construction is a transaction: a subscription that throws must not leave
  // the ones before it registered with nothing left that could reach them.
  try {
    if (wanted.has('active')) {
      subscriptions.push(
        editors.onDidChangeActive((editor) => {
          // One key for all of them. A move between two editors is reported
          // as no editor and then the new one, and what a handler wants after
          // the window is where the focus ended up.
          collect('active', { type: 'active', editor });
        })
      );
    }
    if (wanted.has('selection')) {
      subscriptions.push(
        editors.onDidChangeSelection(({ editor }) => {
          if (concerns(editor.document)) {
            collect(`selection ${String(keyOf(editor.document))}`, { type: 'selection', editor });
          }
        })
      );
    }
    if (wanted.has('open')) {
      subscriptions.push(
        editors.onDidOpenDocument((document) => {
          collectDocument('open', document);
        })
      );
    }
    if (wanted.has('change')) {
      subscriptions.push(
        editors.onDidChangeDocument(({ document, changes }) => {
          // With no spans it is the document turning unsaved or saved, which
          // is not what a handler asking for changes means.
          if (changes.length > 0) {
            collectDocument('change', document);
          }
        })
      );
    }
    if (wanted.has('save')) {
      subscriptions.push(
        editors.onDidSaveDocument((document) => {
          collectDocument('save', document);
        })
      );
    }
    if (wanted.has('close')) {
      subscriptions.push(
        editors.onDidCloseDocument((document) => {
          collectDocument('close', document);
        })
      );
    }
  } catch (error) {
    isDisposed = true;
    flush.cancel();
    for (const subscription of subscriptions.splice(0).reverse()) {
      try {
        subscription.dispose();
      } catch {
        // Already-failing construction: one bad dispose must not hide the cause.
      }
    }
    throw error;
  }

  return {
    dispose(): void {
      isDisposed = true;
      // Nothing may fire after this point: an armed timer would run a handler
      // for a module that has already been torn down.
      flush.cancel();
      pending.clear();

      // Every subscription gets its turn before a failure is reported:
      // stopping at the first throw would leave the ones after it listening
      // for good.
      const failures: unknown[] = [];
      for (const subscription of subscriptions.splice(0)) {
        try {
          subscription.dispose();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length === 1) {
        throw failures[0];
      }
      if (failures.length > 1) {
        throw new AggregateError(failures, 'Several editor watcher subscriptions failed to end.');
      }
    },
  };
}
