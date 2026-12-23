/**
 * Text-editor models above the minimal editor platform port.
 *
 * Public surface: {@link EditorService} resolves the currently focused editor,
 * reads, opens and shows documents, applies cross-file edits, and reports what
 * happens to editors and documents; {@link ActiveEditor} offers read,
 * selection, offset, and edit helpers for one platform editor, and
 * {@link OpenDocument} the read and offset helpers for one document.
 * `toActiveEditor` is shared with text-editor command binding so both entry
 * paths have identical behavior.
 *
 * State and ownership: the service owns no editor or document. Every
 * `editors.active` access asks the adapter again, but an `ActiveEditor` already
 * captured by a caller continues to refer to that one editor. Re-read
 * `editors.active` after an `await` when focus changes matter. An
 * `OpenDocument` is the one exception to "a new object each time": the port
 * hands out one object per open document, and `toOpenDocument` keeps one view
 * per port object, so a document compares with `===` however it was reached.
 * What the service does own is the subscriptions it hands out: each belongs to
 * its caller, and the ones still open when the service is disposed end with it.
 *
 * Host boundary: positions and offsets use UTF-16 code units like VS Code.
 * URIs may use remote or virtual schemes, edits can be refused with `false`,
 * and adapter failures reject. Batch offset conversion checks an optional
 * signal cooperatively; editor mutations themselves use the platform's
 * cancellation/error semantics.
 */
import { createOwnedSubscriptions } from '../../foundation/internal/subscriptions.js';
import type {
  ActiveTextEditor,
  EditorCapability,
  NewTextDocument,
  OpenTextDocument,
  PlatformRegistration,
  ResourceUri,
  ShowDocumentOptions,
  TextContentChange,
  TextEdit,
  TextEditOptions,
  TextPosition,
  TextRange,
  WatchedUri,
  WorkspaceEditOptions,
  WorkspaceTextEdit,
} from '../../foundation/platform/ports.js';
import { serviceToken } from '../../foundation/services/token.js';
import type { ServiceToken } from '../../foundation/services/token.js';
import {
  buildLineStartOffsets,
  lineCharacterToOffset,
  offsetToLineCharacter,
} from '../workspace/text-math.js';

/** Where a document lives. */
export interface DocumentLocation {
  /**
   * The document's `fsPath`. Populated for local files, Remote-SSH/WSL/
   * Codespaces (`vscode-remote`) and virtual file systems (`vscode-vfs`) alike,
   * so treat it as an identity or display string unless `uri.scheme` is
   * `'file'`.
   */
  readonly fsPath: string;
  /** The full URI, scheme included. Check this when the scheme matters. */
  readonly uri: WatchedUri;
}

/**
 * A text document VS Code has loaded.
 *
 * Wider than "a file with a tab on it". A document can be loaded with no
 * editor showing it, an `untitled:` one has no file behind it, and a channel
 * showing in the Output panel is a document as well, so check `uri.scheme`
 * where the difference matters.
 *
 * It is a live view, not a snapshot: every read answers for the document as it
 * is now. One object stands for a document for as long as it stays open, so
 * documents compare with `===` and work as `Map` keys. Once `isClosed` is true
 * the object is stale, and opening the resource again gives a new one.
 *
 * @example
 * ```ts
 * const unsaved = editors.documents().filter((document) => document.isDirty);
 * ```
 */
export interface OpenDocument {
  /** Where the document lives. An `untitled:` document has no meaningful path. */
  readonly uri: WatchedUri;
  /**
   * The document's language id, e.g. `'typescript'`. It can change while the
   * document is open.
   */
  readonly languageId: string;
  /**
   * Goes up with every change to the text, undo and redo included. Compare it
   * with the value read before an `await` to tell whether the text moved on.
   */
  readonly version: number;
  /** Whether the document has changes that are not saved. */
  readonly isDirty: boolean;
  /** Whether the document has never been saved to a file. */
  readonly isUntitled: boolean;
  /**
   * Whether VS Code has let go of the document. Closing a tab is not that: VS
   * Code decides when, and can keep a document long after its tab went.
   */
  readonly isClosed: boolean;
  /** Number of lines in the document. */
  readonly lineCount: number;

  /** The whole document text, or just a span of it. */
  text(range?: TextRange): string;

  /** A line's text, or `''` when the line does not exist. */
  line(line: number): string;

  /** Builds a span from two document offsets. See {@link ActiveEditor.rangeOfOffsets}. */
  rangeOfOffsets(startOffset: number, endOffset: number): TextRange;

  /** The text between two document offsets. */
  textOfOffsets(startOffset: number, endOffset: number): string;

  /**
   * Resolves many offsets to positions in a single pass over the document. See
   * {@link ActiveEditor.positionsAt}.
   */
  positionsAt(offsets: readonly number[], signal?: AbortSignal): readonly TextPosition[];

  /** Resolves many positions to offsets in a single pass. See {@link ActiveEditor.offsetsAt}. */
  offsetsAt(positions: readonly TextPosition[], signal?: AbortSignal): readonly number[];
}

/**
 * One stage of a grouped edit.
 *
 * Receives the editor as it stands after the previous stage, and returns the
 * replacements that stage wants.
 */
export type EditStage = (
  editor: ActiveEditor
) => readonly TextEdit[] | Promise<readonly TextEdit[]>;

/**
 * Everything an extension does to the editor the user is looking at.
 *
 * Obtained from {@link EditorService.active}, so the "is there an editor?"
 * question is answered once, at the top of a handler, instead of by every
 * function separately.
 */
export interface ActiveEditor {
  /**
   * The document this editor shows: its version, whether it is saved, and the
   * object every other route to the same document gives.
   *
   * @example
   * ```ts
   * const sameDocument = editor.document === editors.document(uri);
   * ```
   */
  readonly document: OpenDocument;
  /** The document's language id, e.g. `'typescript'`. */
  readonly languageId: string;
  /** Number of lines in the document. */
  readonly lineCount: number;
  /** The current selections, primary first. */
  readonly selections: readonly TextRange[];

  /**
   * Where the document lives, or undefined for an `untitled:` document, which
   * has no path at all.
   *
   * @example
   * ```ts
   * const location = editor.location();
   * if (location?.uri.scheme === 'file') {
   *   await compile(location.fsPath);
   * }
   * ```
   */
  location(): DocumentLocation | undefined;

  /** The whole document text, or just a span of it. */
  text(range?: TextRange): string;

  /**
   * The primary selection's text, or `''` when nothing is selected.
   *
   * @example
   * ```ts
   * const word = editor.selectedText();
   * ```
   */
  selectedText(): string;

  /** Every non-empty selection's text, in selection order. */
  selectedTexts(): readonly string[];

  /** A line's text, or `''` when the line does not exist. */
  line(line: number): string;

  /** The text of the line the cursor is on. */
  currentLine(): string;

  /**
   * Replaces spans, as one undo step.
   *
   * The whole batch is resolved against the document as it stands when the call
   * starts, so the ranges do not shift out from under each other. Ranges may
   * touch, and edits that meet at one position land in the order they were
   * given. Ranges that overlap are rejected, as VS Code rejects them, with none
   * of the batch applied.
   * Resolves `false` when the platform refuses the edit and rejects on an
   * adapter failure.
   *
   * @example
   * ```ts
   * await editor.edit([{ range, text: 'replacement' }]);
   * ```
   */
  edit(edits: readonly TextEdit[], options?: TextEditOptions): Promise<boolean>;

  /**
   * Runs stages in order, as a single undo step.
   *
   * Each stage is handed the editor *after* the previous stage landed, which is
   * the difference from {@link ActiveEditor.edit}: one batch resolves every
   * replacement against the original document, so it cannot express "sort the
   * lines, then dedupe what sorting produced".
   *
   * Without this, a three-stage pipeline is either three undos or three edits
   * computed against a document that no longer looks like that.
   * Stops and resolves `false` at the first refused stage; a thrown/rejected
   * stage or adapter failure rejects.
   *
   * @example
   * ```ts
   * await editor.editStages(
   *   pipeline.map((stage) => (current) =>
   *     current.selections.map((range) => ({ range, text: stage(current.text(range)) }))
   *   )
   * );
   * ```
   */
  editStages(stages: readonly EditStage[]): Promise<boolean>;

  /** Replaces one span. */
  replace(range: TextRange, text: string): Promise<boolean>;

  /** Inserts text at the cursor. */
  insertAtCursor(text: string): Promise<boolean>;

  /**
   * Rewrites the primary selection. False when nothing is selected, so a
   * command can bail without checking first.
   *
   * @example
   * ```ts
   * await editor.transformSelection((text) => text.toUpperCase());
   * ```
   */
  transformSelection(transform: (text: string) => string): Promise<boolean>;

  /**
   * Rewrites every non-empty selection as one undo step. False when nothing is
   * selected.
   */
  transformSelections(transform: (text: string, index: number) => string): Promise<boolean>;

  /** Moves the cursor and scrolls it into view. */
  moveCursor(position: TextPosition): void;

  /** Selects a span and scrolls it into view. */
  select(range: TextRange): void;

  /** Selects a whole line. Does nothing when the line does not exist. */
  selectLine(line: number): void;

  /**
   * Selects the word at the cursor, using the platform's word definition unless
   * `pattern` overrides it. False when the cursor is not on a word.
   *
   * @example
   * ```ts
   * if (editor.selectWord(/[\w-]+/)) {
   *   const kebab = editor.selectedText();
   * }
   * ```
   */
  selectWord(pattern?: RegExp): boolean;

  /**
   * Builds a span from two document offsets — the shape a regex match gives
   * you.
   *
   * @example
   * ```ts
   * const match = /TODO:/.exec(editor.text());
   * if (match !== null) {
   *   editor.select(editor.rangeOfOffsets(match.index, match.index + match[0].length));
   * }
   * ```
   */
  rangeOfOffsets(startOffset: number, endOffset: number): TextRange;

  /** The text between two document offsets. */
  textOfOffsets(startOffset: number, endOffset: number): string;

  /**
   * Resolves many offsets to positions in a single pass over the document,
   * rather than one lookup each. Out-of-range offsets clamp to the document.
   *
   * `signal` is checked between lookups so a large batch stops promptly.
   *
   * @example
   * ```ts
   * const offsets = [...text.matchAll(/TODO:/g)].map((m) => m.index);
   * const positions = editor.positionsAt(offsets, context.signal);
   * ```
   */
  positionsAt(offsets: readonly number[], signal?: AbortSignal): readonly TextPosition[];

  /**
   * Resolves many positions to offsets in a single pass — the inverse of
   * {@link ActiveEditor.positionsAt}. Out-of-range *lines* clamp; out-of-range
   * characters do not, so pass positions already valid for the document.
   */
  offsetsAt(positions: readonly TextPosition[], signal?: AbortSignal): readonly number[];
}

/** The selections of an editor changed. See {@link EditorService.onDidChangeSelection}. */
export interface SelectionChange {
  /** The editor they changed in, which need not be the focused one. */
  readonly editor: ActiveEditor;
  /** The new selections, primary first. */
  readonly selections: readonly TextRange[];
  /**
   * What moved them, as far as VS Code says: typing or a key, the mouse, or a
   * command, which includes a selection set through {@link ActiveEditor.select}.
   * Undefined when VS Code gives no cause, as when the cursor moves along with
   * an edit.
   */
  readonly kind: 'keyboard' | 'mouse' | 'command' | undefined;
}

/** A document changed. See {@link EditorService.onDidChangeDocument}. */
export interface DocumentChange {
  readonly document: OpenDocument;
  /**
   * The replaced spans, each in the coordinates of the document before the
   * change, last in the document first. Empty when the text did not change and
   * only the document's saved state did.
   */
  readonly changes: readonly TextContentChange[];
  /** Whether undo or redo caused it. Undefined for everything else. */
  readonly reason: 'undo' | 'redo' | undefined;
}

/**
 * Reading and editing text.
 *
 * The `onDid*` members report what VS Code reports, when it reports it, to a
 * listener the caller owns. They are for what is only known while the
 * extension runs: a listener that lives as long as a panel is open, or one
 * that has to see every change the moment it happens. For reacting once
 * things have settled, declare `module.editorWatchers.add`: it collects the
 * events into batches and runs the handler as an Operation.
 *
 * @example
 * ```ts
 * module.commands.handle(Upper, {
 *   inject: { editors: Editors },
 *   execute: async (_context, _args, { editors }) => {
 *     const editor = editors.active;
 *     if (editor === undefined) return false;
 *     return editor.transformSelection((text) => text.toUpperCase());
 *   },
 * });
 * ```
 */
export interface EditorService {
  /**
   * The editor focused at the moment this property is read, or undefined when
   * none is. Read again after an `await` if the current focus matters.
   */
  readonly active: ActiveEditor | undefined;

  /**
   * Applies replacements across any number of files as one transaction. The
   * files need not be open, which is what separates this from
   * {@link ActiveEditor.edit}.
   * Resolves `false` when the workspace edit is refused and rejects on an
   * adapter failure.
   *
   * @example
   * ```ts
   * await editors.editFiles(
   *   matches.map((m) => ({ uri: m.uri, range: m.range, text: m.replacement })),
   *   { label: 'Rename symbol across files' }
   * );
   * ```
   */
  editFiles(edits: readonly WorkspaceTextEdit[], options?: WorkspaceEditOptions): Promise<boolean>;

  /**
   * Every document VS Code has loaded, in the order it lists them, read when
   * called. That is wider than the files with a tab: see {@link OpenDocument}.
   *
   * @example
   * ```ts
   * const unsaved = editors.documents().some((document) => document.isDirty);
   * ```
   */
  documents(): readonly OpenDocument[];

  /**
   * The loaded document at `uri`, or undefined when there is none. Nothing is
   * read from disk: use {@link EditorService.openDocument} for that.
   *
   * @example
   * ```ts
   * const hasUnsavedEdits = editors.document(uri)?.isDirty === true;
   * ```
   */
  document(uri: ResourceUri): OpenDocument | undefined;

  /**
   * Loads a document without showing it, and resolves to the one already
   * loaded when there is one, unsaved changes and all. Pass a
   * {@link NewTextDocument} instead of a URI to create an `untitled:` document.
   *
   * A new document that starts with text has unsaved changes from the first,
   * and VS Code has been seen to give such a document an editor of its own
   * accord a moment after it is created. One that starts empty stays out of
   * sight.
   *
   * Rejects when the resource cannot be read as text: a file that is not
   * there, a binary one.
   *
   * @example
   * ```ts
   * const document = await editors.openDocument(uri);
   * const first = document.line(0);
   * ```
   */
  openDocument(target: ResourceUri | NewTextDocument): Promise<OpenDocument>;

  /**
   * Shows a document in an editor, loading or creating it first when it has
   * to, and resolves to that editor.
   *
   * A document is shown by where it lives, so a reference kept past the
   * document's closing shows whatever is at its URI now. Rejects when the
   * resource cannot be read as text or the editor cannot be opened.
   *
   * @example
   * ```ts
   * // Jump to a place in another file.
   * await editors.show(uri, { selection: range });
   *
   * // A report in a tab of its own, beside the active editor.
   * await editors.show(
   *   { content: report, languageId: 'markdown' },
   *   { column: 'beside', preview: false }
   * );
   * ```
   */
  show(
    target: OpenDocument | ResourceUri | NewTextDocument,
    options?: ShowDocumentOptions
  ): Promise<ActiveEditor>;

  /**
   * Calls `listener` when a different editor takes the focus, or none has it.
   *
   * A move from one editor to another can arrive as two calls, with
   * `undefined` and then with the new editor, so `undefined` does not mean the
   * last editor closed. The Output panel counts as an editor here: while it
   * has the focus, the channel it shows is the active one.
   *
   * The caller owns the subscription. One still open when the application
   * stops is released with it, so a forgotten one lasts for the session rather
   * than past it. The other `onDid*` members are owned the same way.
   *
   * @example
   * ```ts
   * // For as long as the panel is open.
   * const subscription = editors.onDidChangeActive((editor) => {
   *   panel.rpc.emit('active', { path: editor?.location()?.fsPath });
   * });
   * panel.onDidDispose(() => subscription.dispose());
   * ```
   */
  onDidChangeActive(listener: (editor: ActiveEditor | undefined) => void): PlatformRegistration;

  /**
   * Calls `listener` when the selections of an editor change: the user moving
   * the cursor, an edit carrying it along, a command.
   *
   * A selection set through {@link ActiveEditor.select} or
   * {@link ActiveEditor.moveCursor} is reported too, after that call has
   * returned.
   */
  onDidChangeSelection(listener: (change: SelectionChange) => void): PlatformRegistration;

  /**
   * Calls `listener` when VS Code loads a document: a file opened in an
   * editor, one loaded by {@link EditorService.openDocument}, a channel shown
   * in the Output panel.
   *
   * Also called when the language of an open document changes. VS Code reports
   * that as the document closing and opening, so
   * {@link EditorService.onDidCloseDocument} is called first, with the same
   * document.
   */
  onDidOpenDocument(listener: (document: OpenDocument) => void): PlatformRegistration;

  /**
   * Calls `listener` on every change to a document, as VS Code reports it.
   *
   * Edits applied together arrive as one call. Not every call is a change to
   * the text: a document becoming unsaved, or saved again, is reported the
   * same way with `changes` empty, so check its length before treating a call
   * as an edit.
   *
   * A channel showing in the Output panel is a document, and every line
   * written to it is a change. A listener that writes to a log has to leave
   * documents whose `uri.scheme` is `'output'` alone, or it answers its own
   * lines without end.
   *
   * @example
   * ```ts
   * editors.onDidChangeDocument(({ document, changes }) => {
   *   if (changes.length > 0 && document === editors.active?.document) {
   *     preview.invalidate();
   *   }
   * });
   * ```
   */
  onDidChangeDocument(listener: (change: DocumentChange) => void): PlatformRegistration;

  /** Calls `listener` after a document is saved. Its `isDirty` is already false. */
  onDidSaveDocument(listener: (document: OpenDocument) => void): PlatformRegistration;

  /**
   * Calls `listener` when VS Code lets go of a document. Closing its tab is
   * not that: VS Code decides when, and can keep a document long after.
   *
   * Also called when the language of an open document changes, just before
   * {@link EditorService.onDidOpenDocument}. The document is not closed then:
   * its `isClosed` stays false and `languageId` still reads the old language.
   */
  onDidCloseDocument(listener: (document: OpenDocument) => void): PlatformRegistration;
}

/**
 * Injects the application's {@link EditorService}.
 *
 * @group Injection tokens
 */
export const Editors: ServiceToken<EditorService> =
  serviceToken<EditorService>('framework.editors');

/** True when a range covers no characters at all. */
function isEmptyRange(range: TextRange): boolean {
  return range.start.line === range.end.line && range.start.character === range.end.character;
}

/** Throws the way an aborted operation should, without importing the host's error. */
function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

/** The offset arithmetic an editor and a document share. */
interface OffsetReader {
  rangeOfOffsets(startOffset: number, endOffset: number): TextRange;
  textOfOffsets(startOffset: number, endOffset: number): string;
  positionsAt(offsets: readonly number[], signal?: AbortSignal): readonly TextPosition[];
  offsetsAt(positions: readonly TextPosition[], signal?: AbortSignal): readonly number[];
}

/** Builds the offset helpers over whatever reads the text. */
function offsetReader(getText: (range?: TextRange) => string): OffsetReader {
  /**
   * Line-start offsets for the document as it reads right now.
   *
   * Rebuilt per batch rather than cached: an edit between two calls would make
   * a cached table silently wrong, and wrong offsets corrupt a document.
   */
  const lineStarts = (): { readonly starts: readonly number[]; readonly length: number } => {
    const text = getText();
    return { starts: buildLineStartOffsets(text), length: text.length };
  };

  const reader: OffsetReader = {
    rangeOfOffsets(startOffset, endOffset): TextRange {
      const { starts, length } = lineStarts();
      return {
        start: offsetToLineCharacter(starts, length, startOffset),
        end: offsetToLineCharacter(starts, length, endOffset),
      };
    },

    textOfOffsets: (startOffset, endOffset) =>
      getText(reader.rangeOfOffsets(startOffset, endOffset)),

    positionsAt(offsets, signal): readonly TextPosition[] {
      if (offsets.length === 0) {
        return [];
      }
      throwIfAborted(signal);
      const { starts, length } = lineStarts();
      const positions: TextPosition[] = [];
      for (const offset of offsets) {
        throwIfAborted(signal);
        positions.push(offsetToLineCharacter(starts, length, offset));
      }
      return positions;
    },

    offsetsAt(positions, signal): readonly number[] {
      if (positions.length === 0) {
        return [];
      }
      throwIfAborted(signal);
      const { starts } = lineStarts();
      const offsets: number[] = [];
      for (const position of positions) {
        throwIfAborted(signal);
        offsets.push(lineCharacterToOffset(starts, position));
      }
      return offsets;
    },
  };

  return reader;
}

/**
 * One view per port document. The port hands out one object per open document,
 * so keeping one view per port object is what lets two routes to a document
 * meet at the same value. Weak, because a document's lifetime is the
 * platform's: nothing here says when it ends.
 */
const documentViews = new WeakMap<OpenTextDocument, OpenDocument>();

/**
 * Builds the document API over one platform document.
 *
 * The same port object always gives the same view, which is what makes an
 * {@link OpenDocument} comparable with `===`.
 */
function toOpenDocument(document: OpenTextDocument): OpenDocument {
  const known = documentViews.get(document);
  if (known !== undefined) {
    return known;
  }

  const view: OpenDocument = {
    get uri(): WatchedUri {
      return document.uri;
    },
    get languageId(): string {
      return document.languageId;
    },
    get version(): number {
      return document.version;
    },
    get isDirty(): boolean {
      return document.isDirty;
    },
    get isUntitled(): boolean {
      return document.isUntitled;
    },
    get isClosed(): boolean {
      return document.isClosed;
    },
    get lineCount(): number {
      return document.lineCount;
    },

    text: (range) => document.getText(range),

    line(line): string {
      const range = document.lineRange(line);
      return range === undefined ? '' : document.getText(range);
    },

    ...offsetReader((range) => document.getText(range)),
  };

  documentViews.set(document, view);
  return view;
}

/**
 * Builds the editor API over one platform editor.
 *
 * Exported because a text editor command is handed a specific editor rather
 * than the focused one, and both routes have to produce the same shape.
 */
export function toActiveEditor(active: ActiveTextEditor): ActiveEditor {
  const nonEmptySelections = (): readonly TextRange[] =>
    active.selections.filter((selection) => !isEmptyRange(selection));

  const cursor = (): TextPosition | undefined => active.cursor ?? active.selections[0]?.start;

  const editor: ActiveEditor = {
    get document(): OpenDocument {
      return toOpenDocument(active.document);
    },
    get languageId(): string {
      return active.languageId;
    },
    get lineCount(): number {
      return active.lineCount;
    },
    get selections(): readonly TextRange[] {
      return active.selections;
    },

    location(): DocumentLocation | undefined {
      const uri = active.uri;
      return uri.scheme === 'untitled' ? undefined : { fsPath: uri.fsPath, uri };
    },

    text: (range) => active.getText(range),

    selectedText(): string {
      const primary = active.selections[0];
      return primary === undefined || isEmptyRange(primary) ? '' : active.getText(primary);
    },

    selectedTexts: () => nonEmptySelections().map((selection) => active.getText(selection)),

    line(line): string {
      const range = active.lineRange(line);
      return range === undefined ? '' : active.getText(range);
    },

    currentLine(): string {
      const position = cursor();
      return position === undefined ? '' : editor.line(position.line);
    },

    edit: (edits, options) => active.applyEdits(edits, options),

    async editStages(stages): Promise<boolean> {
      if (stages.length === 0) {
        return true;
      }
      // The undo boundaries are placed by position: the first call opens the
      // step, the last closes it, and the ones between add to it. Knowing the
      // whole list up front is what makes that possible -- a caller looping by
      // hand cannot say "no stop after this" without knowing whether more is
      // coming.
      //
      // "First" and "last" mean the first and last stage that *edits*, not the
      // first and last in the list. A stage is free to decide it has nothing to
      // do, and one that does so at either end used to take its boundary with
      // it: the step then never opened or never closed, and a single undo
      // swallowed whatever the user did before or after.
      //
      // Each stage runs in order because a later one reads the document the
      // earlier ones produced, so a stage's edits must land before the next one
      // is asked. The final stage in the list closes the step on its own batch,
      // which is the usual shape and costs nothing extra. When that stage turns
      // out to have nothing to do, the step is closed afterwards by an empty
      // batch carrying only the boundary.
      const finalIndex = stages.length - 1;
      let stepOpen = false;
      let accepted = true;
      try {
        for (const [index, stage] of stages.entries()) {
          const edits = await stage(editor);
          if (edits.length === 0) {
            continue;
          }

          const isFinal = index === finalIndex;
          accepted = await active.applyEdits(edits, {
            undoStop: isFinal ? (stepOpen ? 'after' : 'both') : stepOpen ? 'none' : 'before',
          });
          if (!accepted) break;
          stepOpen = !isFinal;
        }
      } catch (error) {
        if (stepOpen) {
          try {
            await active.applyEdits([], { undoStop: 'after' });
          } catch {
            // Preserve the stage or edit failure if the editor has since closed.
          }
        }
        throw error;
      }
      if (stepOpen && !(await active.applyEdits([], { undoStop: 'after' }))) return false;
      return accepted;
    },

    replace: (range, text) => active.applyEdits([{ range, text }]),

    insertAtCursor(text): Promise<boolean> {
      const position = cursor();
      if (position === undefined) {
        return Promise.resolve(false);
      }
      return active.applyEdits([{ range: { start: position, end: position }, text }]);
    },

    transformSelection(transform): Promise<boolean> {
      const primary = active.selections[0];
      if (primary === undefined || isEmptyRange(primary)) {
        return Promise.resolve(false);
      }
      return active.applyEdits([{ range: primary, text: transform(active.getText(primary)) }]);
    },

    transformSelections(transform): Promise<boolean> {
      const selections = nonEmptySelections();
      if (selections.length === 0) {
        return Promise.resolve(false);
      }
      return active.applyEdits(
        selections.map((selection, index) => ({
          range: selection,
          text: transform(active.getText(selection), index),
        }))
      );
    },

    moveCursor(position): void {
      const range = { start: position, end: position };
      active.select([range]);
      active.reveal(range);
    },

    select(range): void {
      active.select([range]);
      active.reveal(range);
    },

    selectLine(line): void {
      const range = active.lineRange(line);
      if (range !== undefined) {
        editor.select(range);
      }
    },

    selectWord(pattern): boolean {
      const position = cursor();
      if (position === undefined) {
        return false;
      }
      const range = active.wordRangeAt(position, pattern);
      if (range === undefined) {
        return false;
      }
      editor.select(range);
      return true;
    },

    // Read through the editor rather than its document, so an adapter that
    // serves the two from different places still answers for this editor.
    ...offsetReader((range) => active.getText(range)),
  };

  return editor;
}

/**
 * Builds the editor service over a capability.
 *
 * The service tracks the subscriptions it hands out so that disposing it
 * releases the ones still open, and forgets one its caller disposed.
 *
 * @example
 * ```ts
 * const editors = createEditorService(capability);
 * editors.active?.selectedText();
 * ```
 */
export function createEditorService(
  capability: EditorCapability
): EditorService & { dispose(): void } {
  const subscriptions = createOwnedSubscriptions();

  /**
   * Where the document a caller named lives. New text has no URI until it is
   * a document, so that one is created first.
   */
  const locate = async (
    target: OpenDocument | ResourceUri | NewTextDocument
  ): Promise<ResourceUri> => {
    if (isOpenDocument(target)) {
      return target.uri;
    }
    return isResourceUri(target) ? target : (await capability.openDocument(target)).uri;
  };

  return {
    get active(): ActiveEditor | undefined {
      // Resolved per access: the focused editor changes while an application
      // runs, so a captured one would go stale between two awaits.
      const active = capability.active;
      return active === undefined ? undefined : toActiveEditor(active);
    },

    editFiles: (edits, options) => capability.applyWorkspaceEdit(edits, options),

    documents: () => capability.documents().map(toOpenDocument),

    document(uri): OpenDocument | undefined {
      // Compared as text: a URI is opaque above the port, and its string form
      // is the one identity every adapter can give.
      const wanted = uri.toString();
      const found = capability.documents().find((document) => document.uri.toString() === wanted);
      return found === undefined ? undefined : toOpenDocument(found);
    },

    openDocument: async (target) => toOpenDocument(await capability.openDocument(target)),

    show: async (target, options) =>
      toActiveEditor(await capability.showDocument(await locate(target), options)),

    // Each listener is handed the service's own shapes: the editor API over
    // the port's editor, and the one view of the port's document, so what an
    // event carries compares with `===` against what `documents()` gives.
    onDidChangeActive: (listener) =>
      subscriptions.track(() =>
        capability.onDidChangeActive((active) => {
          listener(active === undefined ? undefined : toActiveEditor(active));
        })
      ),

    onDidChangeSelection: (listener) =>
      subscriptions.track(() =>
        capability.onDidChangeSelection((change) => {
          listener({
            editor: toActiveEditor(change.editor),
            selections: change.selections,
            kind: change.kind,
          });
        })
      ),

    onDidOpenDocument: (listener) =>
      subscriptions.track(() =>
        capability.onDidOpenDocument((document) => {
          listener(toOpenDocument(document));
        })
      ),

    onDidChangeDocument: (listener) =>
      subscriptions.track(() =>
        capability.onDidChangeDocument((change) => {
          listener({
            document: toOpenDocument(change.document),
            changes: change.changes,
            reason: change.reason,
          });
        })
      ),

    onDidSaveDocument: (listener) =>
      subscriptions.track(() =>
        capability.onDidSaveDocument((document) => {
          listener(toOpenDocument(document));
        })
      ),

    onDidCloseDocument: (listener) =>
      subscriptions.track(() =>
        capability.onDidCloseDocument((document) => {
          listener(toOpenDocument(document));
        })
      ),

    dispose: () => {
      subscriptions.dispose();
    },
  };
}

/** Tells an open document from the two ways of naming one that is not open yet. */
function isOpenDocument(
  target: OpenDocument | ResourceUri | NewTextDocument
): target is OpenDocument {
  return 'uri' in target;
}

/** Tells a URI from the description of a document that does not exist yet. */
function isResourceUri(target: ResourceUri | NewTextDocument): target is ResourceUri {
  return 'scheme' in target;
}
