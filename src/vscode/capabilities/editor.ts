/**
 * Editor adapter: converts nominal VS Code values to the framework's plain,
 * vscode-free editor port and back again.
 *
 * Keep conversions at this boundary. Returning a native `TextEditor`, `Range`
 * or `WorkspaceEdit` would make feature code untestable without the Extension
 * Host and would let VS Code object identity become part of the public contract.
 */
import * as vscode from 'vscode';

import type {
  ActiveTextEditor,
  EditorCapability,
  NewTextDocument,
  OpenTextDocument,
  ResourceUri,
  ShowDocumentOptions,
  TextDocumentChange,
  TextEdit,
  TextEditOptions,
  TextPosition,
  TextRange,
  TextSelectionChange,
  WorkspaceEditOptions,
  WorkspaceTextEdit,
} from '../../foundation/platform/ports.js';

/**
 * The real editor surface, backed by `vscode.window.activeTextEditor` and
 * `vscode.workspace.applyEdit`.
 *
 * This adapter converts in both directions rather than passing objects through,
 * because the public API expects its nominal `Position` and `Range` values, not
 * the port's plain `{ line, character }` and `{ start, end }` records. The
 * conversion happens once here so everything above the port speaks plain data.
 */

/** Rehydrates a plain position as the nominal class required by VS Code APIs. */
function toPosition(position: TextPosition): vscode.Position {
  return new vscode.Position(position.line, position.character);
}

/** Rehydrates both endpoints; never cast a plain port range to this class. */
function toRange(range: TextRange): vscode.Range {
  return new vscode.Range(toPosition(range.start), toPosition(range.end));
}

/**
 * Narrows a VS Code range to plain data.
 *
 * Copied field by field rather than handed over: a `vscode.Range` carries
 * methods and identity a caller should not come to depend on, and the copy is
 * what makes `toEqual` in a test mean what it looks like it means.
 */
function fromRange(range: vscode.Range): TextRange {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

/**
 * One port document per `vscode.TextDocument`.
 *
 * VS Code keeps a single `TextDocument` object for as long as a document stays
 * open, and hands that object out everywhere: `workspace.textDocuments`, an
 * editor's `document`, every event. Keying on it carries that identity across
 * the port, so two routes to a document meet at one value there too. Weak,
 * because VS Code decides when a document goes.
 */
const wrappedDocuments = new WeakMap<vscode.TextDocument, OpenTextDocument>();

/**
 * Converts one `vscode.TextDocument` into the document port.
 *
 * Every property reads the platform document when asked: the language can be
 * changed, the version moves with each edit, and `isClosed` turns true on the
 * object a caller may still be holding.
 */
function wrapDocument(document: vscode.TextDocument): OpenTextDocument {
  const known = wrappedDocuments.get(document);
  if (known !== undefined) {
    return known;
  }

  const wrapped: OpenTextDocument = {
    // Opaque above the port, like the editor's.
    uri: document.uri,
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

    getText: (range) => document.getText(range === undefined ? undefined : toRange(range)),

    lineRange(line): TextRange | undefined {
      if (line < 0 || line >= document.lineCount) {
        return undefined;
      }
      return fromRange(document.lineAt(line).range);
    },
  };

  wrappedDocuments.set(document, wrapped);
  return wrapped;
}

/** The platform's column for the port's: a number from 1, or one of the two names. */
function toViewColumn(column: NonNullable<ShowDocumentOptions['column']>): vscode.ViewColumn {
  if (column === 'active') {
    return vscode.ViewColumn.Active;
  }
  return column === 'beside' ? vscode.ViewColumn.Beside : column;
}

/**
 * Converts one `vscode.TextEditor` into the editor port.
 *
 * Shared with the command adapter, which is handed a specific editor rather
 * than the focused one: a text editor command and `Editors.active` have to
 * produce the same thing, or a feature would behave differently depending on
 * how its command happened to be declared.
 */
export function wrapActive(editor: vscode.TextEditor): ActiveTextEditor {
  const document = editor.document;

  return {
    get document(): OpenTextDocument {
      return wrapDocument(document);
    },
    // Uri is the deliberate exception to the plain-data copy: the port treats
    // it as opaque and later adapters must hand the same platform value back.
    uri: document.uri,
    // Read when asked, like everything else here: the language of an open
    // document can be changed under an editor a handler is still holding.
    get languageId(): string {
      return document.languageId;
    },
    get lineCount(): number {
      return document.lineCount;
    },

    get selections(): readonly TextRange[] {
      return editor.selections.map(fromRange);
    },
    get cursor(): TextPosition | undefined {
      const active = editor.selections[0]?.active;
      return active === undefined ? undefined : { line: active.line, character: active.character };
    },

    getText: (range) => document.getText(range === undefined ? undefined : toRange(range)),

    lineRange(line): TextRange | undefined {
      if (line < 0 || line >= document.lineCount) {
        return undefined;
      }
      return fromRange(document.lineAt(line).range);
    },

    wordRangeAt(position, pattern): TextRange | undefined {
      const range = document.getWordRangeAtPosition(toPosition(position), pattern);
      return range === undefined ? undefined : fromRange(range);
    },

    applyEdits(edits: readonly TextEdit[], options?: TextEditOptions): Promise<boolean> {
      if (edits.length === 0 && (options?.undoStop === undefined || options.undoStop === 'none')) {
        return Promise.resolve(true);
      }
      // One call: VS Code resolves every replacement against the document as it
      // was when the call started, which is what makes a batch atomic.
      //
      // The undo stops are what let several batches be joined into one step.
      // VS Code takes them per call, so "no stop after this one" is how a
      // caller says "more is coming".
      const stop = options?.undoStop ?? 'both';
      return Promise.resolve(
        editor.edit(
          (builder) => {
            // VS Code drops empty builders before forwarding the undo flags.
            // An empty replacement reaches the undo stack without changing text.
            if (edits.length === 0) {
              const start = new vscode.Position(0, 0);
              builder.replace(new vscode.Range(start, start), '');
            }
            for (const edit of edits) {
              builder.replace(toRange(edit.range), edit.text);
            }
          },
          {
            undoStopBefore: stop === 'both' || stop === 'before',
            undoStopAfter: stop === 'both' || stop === 'after',
          }
        )
      );
    },

    select(selections): void {
      const next = selections.map(
        (range) => new vscode.Selection(toPosition(range.start), toPosition(range.end))
      );
      if (next.length > 0) {
        editor.selections = next;
      }
      // An empty list is ignored because VS Code requires at least one primary
      // selection; keeping the current selection is the least surprising port
      // behavior and matches the fake.
    },

    reveal(range): void {
      editor.revealRange(toRange(range));
    },
  };
}

/**
 * The port's name for what moved a selection.
 *
 * Compared one value at a time rather than switched on: a kind VS Code adds
 * later is a number this type does not list, and it has to come out as "no
 * cause given" rather than cross the port as a number.
 */
function toSelectionKind(
  kind: vscode.TextEditorSelectionChangeKind | undefined
): TextSelectionChange['kind'] {
  if (kind === vscode.TextEditorSelectionChangeKind.Keyboard) {
    return 'keyboard';
  }
  if (kind === vscode.TextEditorSelectionChangeKind.Mouse) {
    return 'mouse';
  }
  return kind === vscode.TextEditorSelectionChangeKind.Command ? 'command' : undefined;
}

/** The port's name for why a document changed. Anything but an undo or a redo has none. */
function toChangeReason(
  reason: vscode.TextDocumentChangeReason | undefined
): TextDocumentChange['reason'] {
  if (reason === vscode.TextDocumentChangeReason.Undo) {
    return 'undo';
  }
  return reason === vscode.TextDocumentChangeReason.Redo ? 'redo' : undefined;
}

/**
 * Creates the real editor capability.
 *
 * This object retains no editor, and subscribes to an event only for as long
 * as a caller holds the subscription it asked for. `active` is read on every
 * access so a focus change cannot leave callers with a stale wrapper unless
 * they deliberately keep the returned snapshot themselves. Documents are the
 * exception: {@link wrapDocument} gives one object per open document.
 *
 * Events are passed on as VS Code fires them, converted and nothing else. What
 * an event carries is wrapped the way a read would wrap it, so a document
 * arriving in one is the object `documents()` lists.
 *
 * @example
 * ```ts
 * const capability = createVSCodeEditorCapability();
 * capability.active?.getText();
 * ```
 */
export function createVSCodeEditorCapability(): EditorCapability {
  return {
    get active(): ActiveTextEditor | undefined {
      const editor = vscode.window.activeTextEditor;
      return editor === undefined ? undefined : wrapActive(editor);
    },

    // `async` so an abort surfaces as a rejection rather than a synchronous
    // throw from a function whose type says it returns a promise.
    async applyWorkspaceEdit(
      edits: readonly WorkspaceTextEdit[],
      options: WorkspaceEditOptions = {}
    ): Promise<boolean> {
      const { label, needsConfirmation, isRefactoring } = options;
      // VS Code's metadata contract requires a label whenever confirmation is
      // specified. The port permits either field independently, so fill the
      // neutral counterpart here instead of leaking that platform quirk upward.
      const metadata: vscode.WorkspaceEditEntryMetadata | undefined =
        label !== undefined || needsConfirmation !== undefined
          ? { label: label ?? '', needsConfirmation: needsConfirmation ?? false }
          : undefined;

      const edit = new vscode.WorkspaceEdit();
      for (const entry of edits) {
        // Checked per entry: assembling a hundred thousand replacements the
        // caller has already given up on helps nobody.
        options.signal?.throwIfAborted();
        // The port carries the platform's own Uri through opaquely, the way
        // `SettingsScope.resource` and `RelativePatternLike.baseUri` already do:
        // a caller gets one from `editors.active.location()` or `Uri.file`, and
        // nothing above the port constructs one.
        edit.replace(entry.uri as vscode.Uri, toRange(entry.range), entry.text, metadata);
      }

      return vscode.workspace.applyEdit(
        edit,
        isRefactoring === undefined ? undefined : { isRefactoring }
      );
    },

    documents: () => vscode.workspace.textDocuments.map(wrapDocument),

    async openDocument(target: ResourceUri | NewTextDocument): Promise<OpenTextDocument> {
      if ('scheme' in target) {
        // The port carries the platform's own Uri through opaquely.
        return wrapDocument(await vscode.workspace.openTextDocument(target as vscode.Uri));
      }
      return wrapDocument(
        await vscode.workspace.openTextDocument({
          ...(target.content === undefined ? {} : { content: target.content }),
          ...(target.languageId === undefined ? {} : { language: target.languageId }),
        })
      );
    },

    async showDocument(
      uri: ResourceUri,
      options: ShowDocumentOptions = {}
    ): Promise<ActiveTextEditor> {
      // VS Code resolves the Uri to the document it has open there, `untitled:`
      // ones included, and loads the resource when it has none. Only the
      // options that were given are sent, so what the caller left unsaid stays
      // VS Code's to decide: whether the tab is a preview then follows the
      // user's settings.
      const editor = await vscode.window.showTextDocument(uri as vscode.Uri, {
        ...(options.column === undefined ? {} : { viewColumn: toViewColumn(options.column) }),
        ...(options.preserveFocus === undefined ? {} : { preserveFocus: options.preserveFocus }),
        ...(options.preview === undefined ? {} : { preview: options.preview }),
        ...(options.selection === undefined ? {} : { selection: toRange(options.selection) }),
      });
      return wrapActive(editor);
    },

    onDidChangeActive: (listener) =>
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        listener(editor === undefined ? undefined : wrapActive(editor));
      }),

    onDidChangeSelection: (listener) =>
      vscode.window.onDidChangeTextEditorSelection((event) => {
        listener({
          editor: wrapActive(event.textEditor),
          selections: event.selections.map(fromRange),
          kind: toSelectionKind(event.kind),
        });
      }),

    onDidOpenDocument: (listener) =>
      vscode.workspace.onDidOpenTextDocument((document) => {
        listener(wrapDocument(document));
      }),

    onDidChangeDocument: (listener) =>
      vscode.workspace.onDidChangeTextDocument((event) => {
        listener({
          document: wrapDocument(event.document),
          changes: event.contentChanges.map((change) => ({
            range: fromRange(change.range),
            rangeOffset: change.rangeOffset,
            rangeLength: change.rangeLength,
            text: change.text,
          })),
          reason: toChangeReason(event.reason),
        });
      }),

    onDidSaveDocument: (listener) =>
      vscode.workspace.onDidSaveTextDocument((document) => {
        listener(wrapDocument(document));
      }),

    onDidCloseDocument: (listener) =>
      vscode.workspace.onDidCloseTextDocument((document) => {
        listener(wrapDocument(document));
      }),
  };
}
