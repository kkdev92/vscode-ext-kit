/**
 * Port-level editor fake backed by in-memory text documents.
 *
 * Text and range arithmetic are real enough to exercise feature logic, and a
 * batch of edits follows VS Code's rules: overlapping ranges are rejected, and
 * edits that meet at one position land in the order they were given. Documents
 * keep what VS Code keeps about them: a version that goes up with each change,
 * whether they are saved, and one object per document for as long as it stays
 * open.
 *
 * Events are fired the way VS Code fires them, in the order it was measured
 * to: a move between two editors passes through no editor, the first edit of a
 * saved document is followed by a change that carries no text, a save is
 * preceded by two of those, and a change of language is a close and an open of
 * the same document. A control fires its events before it returns. A selection
 * set through the port is reported after that call returns, as VS Code
 * reports it.
 *
 * Workbench concerns remain out of scope: there is no language service, undo
 * implementation, concurrent edit conflict, file system or rendered viewport,
 * and inserted text keeps its own line endings rather than taking the
 * document's. An edit does not move the selections, so no selection change
 * follows one, and returning to an editor reports no selection either; VS Code
 * reports both. With no file system, a document exists once `_open` has put it
 * there, and saving one only marks it saved. Cross-file edits are recorded,
 * not applied, and fire nothing.
 */
import {
  buildLineStartOffsets,
  offsetToLineCharacter,
} from '../../capabilities/workspace/text-math.js';
import { createEmitter } from '../../foundation/internal/emitter.js';
import type { Emitter } from '../../foundation/internal/emitter.js';
import type {
  ActiveTextEditor,
  EditorCapability,
  NewTextDocument,
  OpenTextDocument,
  PlatformRegistration,
  ResourceUri,
  ShowDocumentOptions,
  TextContentChange,
  TextDocumentChange,
  TextEdit,
  TextEditOptions,
  TextPosition,
  TextRange,
  TextSelectionChange,
  WatchedUri,
  WorkspaceEditOptions,
  WorkspaceTextEdit,
} from '../../foundation/platform/ports.js';

/** A cross-file edit as the fake recorded it. */
export interface RecordedWorkspaceEdit {
  readonly edits: readonly WorkspaceTextEdit[];
  readonly options: WorkspaceEditOptions;
}

/** A request to show a document, as the fake recorded it. */
export interface RecordedShownDocument {
  readonly uri: WatchedUri;
  readonly options: ShowDocumentOptions;
}

/**
 * In-memory editor capability for deterministic feature tests.
 * Methods prefixed with `_` are test controls, never production port members.
 *
 * A control that takes a `uri` takes it as text, in either form a URI is
 * written (`file:/work/a.ts` or `file:///work/a.ts`), and means the document
 * in the active editor when it is left out. Naming a URI that nothing is open
 * at throws, so a mistyped one fails where it was written.
 */
export interface FakeEditor extends EditorCapability {
  /**
   * Opens a document and gives its editor the focus, as a user opening a file
   * does: the document opens, then the active editor changes.
   *
   * Several documents can be open at once. Opening a URI that is already open
   * replaces that document, the way closing it and opening it again would.
   */
  _open(options: {
    readonly text: string;
    readonly uri?: string;
    readonly languageId?: string;
    readonly selections?: readonly TextRange[];
    /**
     * `false` loads the document with no editor on it, which is also how a
     * test puts a file where `openDocument` will find it.
     *
     * @defaultValue true
     */
    readonly show?: boolean;
    /**
     * Whether it starts with unsaved changes.
     *
     * @defaultValue `true` for an `untitled:` document with text, otherwise `false`
     */
    readonly dirty?: boolean;
  }): void;
  /**
   * Closes a document, as the editor does when it lets go of one. Closing the
   * one in the active editor leaves `active` undefined, whatever else is open.
   */
  _close(uri?: string): void;
  /**
   * Moves the focus to the editor of an open document, or to no editor at all.
   * From one editor to another the active editor changes twice, to none and
   * then to the new one.
   */
  _focus(uri: string | undefined): void;
  /**
   * Changes a document's text the way typing in it does: the version goes up
   * and the document has unsaved changes. Follows the rules of a batch given
   * to the port, and a batch that changes nothing is ignored.
   *
   * The batch is one change event, whatever it holds. Pass `reason` to make it
   * the change an undo or a redo causes.
   */
  _edit(
    edits: readonly TextEdit[],
    options?: { readonly uri?: string; readonly reason?: 'undo' | 'redo' | undefined }
  ): void;
  /**
   * Sets the selections of a document's editor the way the user does, and
   * reports the change. Selections the editor already has report nothing.
   */
  _select(
    selections: readonly TextRange[],
    options?: {
      readonly uri?: string;
      /**
       * What the change says moved them. An `undefined` that is passed is
       * kept: VS Code gives no cause for a cursor carried along by an edit.
       *
       * @defaultValue 'keyboard'
       */
      readonly kind?: TextSelectionChange['kind'];
    }
  ): void;
  /** Saves a document that has unsaved changes. Saving any other does nothing. */
  _save(uri?: string): void;
  /**
   * Changes a document's language. The document stays the same object, and the
   * change is reported as that document closing and opening.
   */
  _setLanguage(languageId: string, uri?: string): void;
  /** A document's current text, including every edit applied so far. */
  _text(uri?: string): string;
  /** Makes the next `applyEdits` resolve false, as a refused edit does. */
  _refuseNextEdit(): void;
  /** Every span revealed, in order. */
  readonly revealed: readonly TextRange[];
  /**
   * The undo boundary each applied batch asked for, in order.
   *
   * A grouped edit is `['before', 'none', …, 'after']`; a lone one is
   * `['both']`. There is no in-memory undo stack to observe, so this is how a
   * test checks that a pipeline is one step rather than several.
   */
  readonly undoStops: readonly NonNullable<TextEditOptions['undoStop']>[];
  /** Every cross-file edit requested, in order. */
  readonly workspaceEdits: readonly RecordedWorkspaceEdit[];
  /** Every document shown through the port, with the options asked for, in order. */
  readonly shown: readonly RecordedShownDocument[];
}

const position = (line: number, character: number): TextPosition => ({ line, character });

/**
 * Puts a range's ends in document order.
 *
 * `vscode.Selection.start`/`end` are always ordered however the user dragged,
 * so a fake that stored a right-to-left selection as given would let code pass
 * here and misbehave against the real editor.
 */
function ordered(range: TextRange): TextRange {
  const { start, end } = range;
  const startsFirst =
    start.line < end.line || (start.line === end.line && start.character <= end.character);
  return startsFirst ? { start, end } : { start: end, end: start };
}

/** Where `a` sits relative to `b` in the document: negative when before. */
const comparePositions = (a: TextPosition, b: TextPosition): number =>
  a.line === b.line ? a.character - b.character : a.line - b.line;

/**
 * Whether two lists of selections are the same, direction included.
 *
 * VS Code reports a selection change only when they are not, so setting the
 * selections an editor already has is silent.
 */
function sameSelections(a: readonly TextRange[], b: readonly TextRange[]): boolean {
  return (
    a.length === b.length &&
    a.every((range, index) => {
      const other = b[index];
      return (
        other !== undefined &&
        comparePositions(range.start, other.start) === 0 &&
        comparePositions(range.end, other.end) === 0
      );
    })
  );
}

/**
 * VS Code's own test for a batch it will not apply.
 *
 * With the ranges ordered by where they end and then by where they start, one
 * that starts before its predecessor ended overlaps it. Ranges that only touch
 * pass, so an insert at either end of a replaced span is a legal batch.
 */
function hasOverlap(edits: readonly TextEdit[]): boolean {
  const ranges = edits
    .map((edit) => ordered(edit.range))
    .sort((a, b) => comparePositions(a.end, b.end) || comparePositions(a.start, b.start));
  let previous: TextRange | undefined;
  for (const range of ranges) {
    if (previous !== undefined && comparePositions(range.start, previous.end) < 0) {
      return true;
    }
    previous = range;
  }
  return false;
}

/**
 * Builds a fake `WatchedUri` from a URI string: the short `scheme:path`, or the
 * full `scheme://authority/path` that a URI's own `toString()` gives.
 *
 * It reads back as VS Code writes a URI, `//` only before an authority or for
 * `file`, so `file:///work/a.ts` and `untitled:Untitled-1` both round-trip.
 * Nothing is percent-encoded or decoded.
 */
function fakeDocumentUri(raw: string): WatchedUri {
  const separator = raw.indexOf(':');
  const scheme = separator === -1 ? 'file' : raw.slice(0, separator);
  const rest = separator === -1 ? raw : raw.slice(separator + 1);
  const pathStart = rest.startsWith('//') ? rest.indexOf('/', 2) : 0;
  const authority = rest.startsWith('//')
    ? rest.slice(2, pathStart === -1 ? undefined : pathStart)
    : '';
  const path = pathStart === -1 ? '' : rest.slice(pathStart);
  const prefix =
    authority.length > 0 || scheme === 'file' ? `${scheme}://${authority}` : `${scheme}:`;
  return { scheme, path, fsPath: path, toString: () => `${prefix}${path}` };
}

/**
 * Creates a fake editor capability over in-memory documents.
 *
 * A document is a real string that same-document edits rewrite, so a test exercises
 * the service's own offset and range arithmetic rather than a recording of the
 * calls it made. Line endings are honoured as written: pass `\r\n` text and the
 * offsets come out with `\r\n` semantics. Workspace edits are only recorded;
 * asserting their application belongs in an adapter/Extension Host test.
 *
 * A document gets an editor only when one is asked for. The fake gives none of
 * its own accord, which VS Code has been seen to do for a new document that
 * starts with text.
 *
 * @example
 * ```ts
 * const editors = createFakeEditor();
 * editors._open({ text: 'hello world', selections: [{ start: {line:0,character:0}, end: {line:0,character:5} }] });
 *
 * // A second document, loaded but not shown, for `openDocument` to find.
 * editors._open({ uri: 'file:/workspace/notes.md', text: '# Notes', languageId: 'markdown', show: false });
 * ```
 */
export function createFakeEditor(): FakeEditor {
  interface Document {
    text: string;
    readonly uri: WatchedUri;
    languageId: string;
    selections: readonly TextRange[];
    version: number;
    dirty: boolean;
    closed: boolean;
    /** The one object the port hands out for this document. */
    readonly view: OpenTextDocument;
  }

  /** Every loaded document, in the order it was opened. */
  const open: Document[] = [];
  /** The document whose editor has the focus. */
  let focused: Document | undefined;
  let untitledCount = 0;
  let refuseNextEdit = false;
  const revealed: TextRange[] = [];
  const workspaceEdits: RecordedWorkspaceEdit[] = [];
  const undoStops: NonNullable<TextEditOptions['undoStop']>[] = [];
  const shown: RecordedShownDocument[] = [];

  const activeChanged = createEmitter<ActiveTextEditor | undefined>();
  const selectionChanged = createEmitter<TextSelectionChange>();
  const documentOpened = createEmitter<OpenTextDocument>();
  const documentChanged = createEmitter<TextDocumentChange>();
  const documentSaved = createEmitter<OpenTextDocument>();
  const documentClosed = createEmitter<OpenTextDocument>();

  const lineRangeOf = (text: string, line: number): TextRange | undefined => {
    const starts = buildLineStartOffsets(text);
    if (line < 0 || line >= starts.length) {
      return undefined;
    }
    const start = starts[line] ?? 0;
    // A line's range stops before its terminator, as `TextLine.range` does.
    // All three terminators, because `buildLineStartOffsets` counts all three
    // (VS Code's piece tree does too): stripping only `\r?\n` left a lone CR
    // inside the line body, so a CR-delimited document reported line text and
    // line ranges that disagreed with the real editor.
    const nextStart = starts[line + 1];
    const end = nextStart === undefined ? text.length : nextStart;
    const body = text.slice(start, end).replace(/\r\n$|\n$|\r$/, '');
    return { start: position(line, 0), end: position(line, body.length) };
  };

  /**
   * The position the text has for `at`, moved the way VS Code moves one that it
   * does not have: past the end of a line to that end, and past the last line to
   * the end of the text. "To character 9999" is the rest of a line, not of the
   * document.
   */
  const placed = (text: string, at: TextPosition): TextPosition => {
    if (at.line < 0) {
      return position(0, 0);
    }
    const last = buildLineStartOffsets(text).length - 1;
    const end = lineRangeOf(text, Math.min(at.line, last))?.end ?? position(0, 0);
    return at.line > last
      ? end
      : position(at.line, Math.max(0, Math.min(at.character, end.character)));
  };

  /** Offset of a position in `text`. */
  const offsetOf = (text: string, at: TextPosition): number => {
    const { line, character } = placed(text, at);
    return (buildLineStartOffsets(text)[line] ?? 0) + character;
  };

  const textOf = (document: Document, range: TextRange | undefined): string => {
    if (range === undefined) {
      return document.text;
    }
    const from = offsetOf(document.text, range.start);
    const to = offsetOf(document.text, range.end);
    return document.text.slice(Math.min(from, to), Math.max(from, to));
  };

  /** VS Code's default word definition, near enough for a fake. */
  const DEFAULT_WORD = /[A-Za-z0-9_]+/g;

  /** Adds a document to the open ones. Its view is made here, once. */
  const load = (fields: {
    readonly uri: WatchedUri;
    readonly text: string;
    readonly languageId: string;
    readonly selections?: readonly TextRange[] | undefined;
    readonly dirty: boolean;
  }): Document => {
    const document: Document = {
      text: fields.text,
      uri: fields.uri,
      languageId: fields.languageId,
      selections: [...(fields.selections ?? [{ start: position(0, 0), end: position(0, 0) }])],
      // VS Code opens a document at version 1.
      version: 1,
      dirty: fields.dirty,
      closed: false,
      view: {
        uri: fields.uri,
        get languageId(): string {
          return document.languageId;
        },
        get version(): number {
          return document.version;
        },
        get isDirty(): boolean {
          return document.dirty;
        },
        isUntitled: fields.uri.scheme === 'untitled',
        get isClosed(): boolean {
          return document.closed;
        },
        get lineCount(): number {
          return buildLineStartOffsets(document.text).length;
        },
        getText: (range) => textOf(document, range),
        lineRange: (line) => lineRangeOf(document.text, line),
      },
    };
    open.push(document);
    return document;
  };

  /**
   * Takes a document out of the open ones. What still holds its view sees it
   * closed.
   *
   * Everything is put right before anything is reported, and the document is
   * reported before the editor, which is the order VS Code works in: a
   * listener told a document closed already reads `active` without it.
   */
  const unload = (document: Document): void => {
    const index = open.indexOf(document);
    if (index >= 0) {
      open.splice(index, 1);
    }
    document.closed = true;
    const hadFocus = focused === document;
    if (hadFocus) {
      focused = undefined;
    }
    documentClosed.fire(document.view);
    if (hadFocus) {
      activeChanged.fire(undefined);
    }
  };

  const find = (uri: string): Document | undefined => {
    const wanted = fakeDocumentUri(uri).toString();
    return open.find((document) => document.uri.toString() === wanted);
  };

  /**
   * The document a control means: the one at `uri`, or the active editor's.
   *
   * Naming a URI nothing is open at is a mistake in the test, and saying so
   * here is kinder than an assertion failing later for no visible reason.
   * Leaving the URI out with no editor focused stays a no-op, as closing an
   * editor that is not there always was.
   */
  const target = (uri: string | undefined): Document | undefined => {
    if (uri === undefined) {
      return focused;
    }
    const document = find(uri);
    if (document === undefined) {
      throw new Error(`The fake editor has no document at ${fakeDocumentUri(uri).toString()}.`);
    }
    return document;
  };

  /**
   * Applies a batch to a document's text and reports it. False when the batch
   * changed nothing.
   *
   * Applied from the end of the document backwards, so every edit's offsets
   * are still those of the document the batch started from. The order is VS
   * Code's: by where a range ends, then where it starts, then by position in
   * the batch. That last part is what makes two inserts at one position land
   * in the order they were given, and an insert at the start of a replaced
   * span land before the replacement.
   *
   * Reported as VS Code reports a batch: one change, its spans in that same
   * order and in the coordinates the batch started from. A document that had
   * no unsaved changes turns unsaved in a second change, which carries no
   * text, so the listener of the first still reads `isDirty` as false.
   */
  const applyBatch = (
    document: Document,
    edits: readonly TextEdit[],
    reason?: 'undo' | 'redo'
  ): boolean => {
    const before = document.text;
    const resolved = edits
      .map((edit, index) => {
        const one = offsetOf(before, edit.range.start);
        const other = offsetOf(before, edit.range.end);
        return { from: Math.min(one, other), to: Math.max(one, other), text: edit.text, index };
      })
      // An empty replacement of an empty span is nothing at all, and VS Code
      // drops it before it counts as a change.
      .filter((edit) => edit.from !== edit.to || edit.text.length > 0)
      .sort((a, b) => b.to - a.to || b.from - a.from || b.index - a.index);
    if (resolved.length === 0) {
      return false;
    }
    const starts = buildLineStartOffsets(before);
    const changes: TextContentChange[] = resolved.map((edit) => ({
      range: {
        start: offsetToLineCharacter(starts, before, edit.from),
        end: offsetToLineCharacter(starts, before, edit.to),
      },
      rangeOffset: edit.from,
      rangeLength: edit.to - edit.from,
      text: edit.text,
    }));
    for (const edit of resolved) {
      document.text = document.text.slice(0, edit.from) + edit.text + document.text.slice(edit.to);
    }
    // One step per batch, however many replacements it carried.
    document.version += 1;
    documentChanged.fire({ document: document.view, changes, reason });
    if (!document.dirty) {
      document.dirty = true;
      documentChanged.fire({ document: document.view, changes: [], reason: undefined });
    }
    return true;
  };

  /**
   * Moves the focus and reports it. Between two editors VS Code reports no
   * editor first, and `active` reads undefined while it does.
   */
  const focus = (next: Document | undefined): void => {
    if (focused === next) {
      return;
    }
    if (focused !== undefined && next !== undefined) {
      focused = undefined;
      activeChanged.fire(undefined);
    }
    focused = next;
    activeChanged.fire(next === undefined ? undefined : editorOf(next));
  };

  /**
   * Sets a document's selections and reports the change, unless they are the
   * ones it already has.
   */
  const select = (
    document: Document,
    selections: readonly TextRange[],
    kind: TextSelectionChange['kind'],
    report: (fire: () => void) => void
  ): void => {
    if (selections.length === 0 || sameSelections(document.selections, selections)) {
      return;
    }
    document.selections = [...selections];
    const reported = selections.map(ordered);
    report(() => {
      selectionChanged.fire({ editor: editorOf(document), selections: reported, kind });
    });
  };

  const editorOf = (document: Document): ActiveTextEditor => ({
    document: document.view,
    uri: document.uri,
    get languageId(): string {
      return document.languageId;
    },
    get lineCount(): number {
      return buildLineStartOffsets(document.text).length;
    },
    get selections(): readonly TextRange[] {
      return document.selections.map(ordered);
    },
    get cursor(): TextPosition | undefined {
      return document.selections[0]?.end;
    },

    getText: (range) => textOf(document, range),

    lineRange: (line) => lineRangeOf(document.text, line),

    wordRangeAt(asked, pattern): TextRange | undefined {
      const at = placed(document.text, asked);
      const line = lineRangeOf(document.text, at.line);
      if (line === undefined) {
        return undefined;
      }
      const lineText = document.text.slice(
        offsetOf(document.text, line.start),
        offsetOf(document.text, line.end)
      );
      const source = pattern ?? DEFAULT_WORD;
      // A caller's pattern need not be global; matchAll requires it to be.
      const scanner = new RegExp(
        source.source,
        source.flags.includes('g') ? source.flags : `${source.flags}g`
      );
      for (const match of lineText.matchAll(scanner)) {
        const from = match.index;
        const to = from + match[0].length;
        // Inclusive at both ends: a cursor sitting just after a word is still
        // "on" it, which is what VS Code does.
        if (at.character >= from && at.character <= to) {
          return { start: position(at.line, from), end: position(at.line, to) };
        }
      }
      return undefined;
    },

    applyEdits(edits: readonly TextEdit[], options?: TextEditOptions): Promise<boolean> {
      // Before anything else, as VS Code checks before a batch leaves the
      // extension host: a closed editor and overlapping ranges are a rejection
      // rather than a refusal, and none of the batch is applied.
      if (document.closed) {
        return Promise.reject(new Error('TextEditor#edit not possible on closed editors'));
      }
      const inPlace = edits.map(({ range }) => ({
        range: { start: placed(document.text, range.start), end: placed(document.text, range.end) },
        text: '',
      }));
      if (hasOverlap(inPlace)) {
        return Promise.reject(new Error('Overlapping ranges are not allowed!'));
      }
      if (refuseNextEdit) {
        refuseNextEdit = false;
        return Promise.resolve(false);
      }
      // Recorded rather than acted on: undo grouping is a platform behaviour
      // with no in-memory equivalent, and a test that cares asserts on what the
      // service asked for.
      undoStops.push(options?.undoStop ?? 'both');
      applyBatch(document, edits);
      return Promise.resolve(true);
    },

    select(selections): void {
      if (document.closed) {
        return;
      }
      // Reported once this call has returned: VS Code applies the selection in
      // the window and tells the extension host afterwards, so code that sets
      // a selection never finds its own listener called in the middle of it.
      select(document, selections, 'command', (fire) => {
        queueMicrotask(fire);
      });
    },

    reveal(range): void {
      revealed.push(range);
    },
  });

  /**
   * One subscription per call. A listener passed twice is called twice and
   * each handle ends its own, which is how VS Code counts them.
   */
  const subscribe = <T>(emitter: Emitter<T>, listener: (value: T) => void): PlatformRegistration =>
    emitter.event((value) => {
      listener(value);
    });

  /** What VS Code says about a resource it cannot read, with the fake's reason. */
  const cannotOpen = (uri: ResourceUri): Error =>
    new Error(
      `cannot open ${uri.toString()}. Detail: The fake editor has no document there. ` +
        'Put one there first with _open({ uri, text, show: false }).'
    );

  return {
    get active(): ActiveTextEditor | undefined {
      return focused === undefined ? undefined : editorOf(focused);
    },

    applyWorkspaceEdit(edits, options = {}): Promise<boolean> {
      // Checked per entry, like the adapter, so a huge batch the caller has
      // given up on stops early. Reported as a rejection rather than a
      // synchronous throw: a promise-returning function that throws inline
      // forces every caller to write both a try/catch and a .catch.
      for (let index = 0; index < edits.length; index += 1) {
        if (options.signal?.aborted === true) {
          return Promise.reject(options.signal.reason as Error);
        }
      }
      workspaceEdits.push({ edits: [...edits], options });
      return Promise.resolve(true);
    },

    documents: () => open.map((document) => document.view),

    openDocument(wanted: ResourceUri | NewTextDocument): Promise<OpenTextDocument> {
      if ('scheme' in wanted) {
        // No file system: what is open is all there is to find.
        const found = find(wanted.toString());
        return found === undefined
          ? Promise.reject(cannotOpen(wanted))
          : Promise.resolve(found.view);
      }
      untitledCount += 1;
      const created = load({
        uri: fakeDocumentUri(`untitled:Untitled-${String(untitledCount)}`),
        text: wanted.content ?? '',
        languageId: wanted.languageId ?? 'plaintext',
        // VS Code marks a document made this way unsaved, with or without text.
        dirty: true,
      });
      // Marking it unsaved is a step of its own in VS Code, reported as a
      // change that carries no text. Both events are out before the caller has
      // the document.
      documentOpened.fire(created.view);
      documentChanged.fire({ document: created.view, changes: [], reason: undefined });
      return Promise.resolve(created.view);
    },

    showDocument(uri, options = {}): Promise<ActiveTextEditor> {
      // No file system here either: only what is open can be shown.
      const document = find(uri.toString());
      if (document === undefined) {
        return Promise.reject(cannotOpen(uri));
      }
      shown.push({ uri: document.uri, options });
      // Whatever `preserveFocus` says: VS Code keeps the keyboard where it was
      // and still reports the shown editor as the active one.
      focus(document);
      if (options.selection !== undefined) {
        // Unlike a selection set on an editor, this one is reported before the
        // caller has the editor.
        select(document, [options.selection], 'command', (fire) => {
          fire();
        });
      }
      return Promise.resolve(editorOf(document));
    },

    onDidChangeActive: (listener) => subscribe(activeChanged, listener),
    onDidChangeSelection: (listener) => subscribe(selectionChanged, listener),
    onDidOpenDocument: (listener) => subscribe(documentOpened, listener),
    onDidChangeDocument: (listener) => subscribe(documentChanged, listener),
    onDidSaveDocument: (listener) => subscribe(documentSaved, listener),
    onDidCloseDocument: (listener) => subscribe(documentClosed, listener),

    _open(options): void {
      const uri = fakeDocumentUri(options.uri ?? 'file:/workspace/sample.ts');
      const replaced = find(uri.toString());
      if (replaced !== undefined) {
        unload(replaced);
      }
      const document = load({
        uri,
        text: options.text,
        languageId: options.languageId ?? 'typescript',
        selections: options.selections,
        dirty: options.dirty ?? (uri.scheme === 'untitled' && options.text.length > 0),
      });
      // Reported while the editor that had the focus still has it: VS Code
      // announces a document before the editor it is about to appear in.
      documentOpened.fire(document.view);
      if (options.show !== false) {
        focus(document);
      }
    },

    _close(uri): void {
      const document = target(uri);
      if (document !== undefined) {
        unload(document);
      }
    },

    _focus(uri): void {
      focus(uri === undefined ? undefined : target(uri));
    },

    _edit(edits, options = {}): void {
      const document = target(options.uri);
      if (document === undefined) {
        return;
      }
      if (hasOverlap(edits)) {
        throw new Error('Overlapping ranges are not allowed!');
      }
      applyBatch(document, edits, options.reason);
    },

    _select(selections, options = {}): void {
      const document = target(options.uri);
      if (document === undefined) {
        return;
      }
      // `in`, because an `undefined` that was passed is a kind in its own right.
      const kind = 'kind' in options ? options.kind : 'keyboard';
      select(document, selections, kind, (fire) => {
        fire();
      });
    },

    _save(uri): void {
      const document = target(uri);
      if (document === undefined || !document.dirty) {
        return;
      }
      document.dirty = false;
      // VS Code reports the document turning saved twice before it reports the
      // save, and both read `isDirty` as false already.
      documentChanged.fire({ document: document.view, changes: [], reason: undefined });
      documentChanged.fire({ document: document.view, changes: [], reason: undefined });
      documentSaved.fire(document.view);
    },

    _setLanguage(languageId, uri): void {
      const document = target(uri);
      // Setting the language a document already has is nothing to VS Code.
      if (document === undefined || document.languageId === languageId) {
        return;
      }
      // Closed under the old language, opened under the new: the listener of
      // the first still reads the language the document is leaving.
      documentClosed.fire(document.view);
      document.languageId = languageId;
      documentOpened.fire(document.view);
    },

    _text(uri): string {
      return target(uri)?.text ?? '';
    },

    _refuseNextEdit(): void {
      refuseNextEdit = true;
    },

    revealed,
    workspaceEdits,
    undoStops,
    shown,
  };
}
