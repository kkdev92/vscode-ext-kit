/**
 * Shared EditorCapability contract for the fake and VS Code adapter, followed by
 * adapter-only identity/conversion checks. The independent class-based `vscode`
 * stand-in catches plain-data/platform-object leaks; change this file whenever
 * the editor port, fake semantics or adapter conversion changes.
 */
import { describe, expect, it, vi } from 'vitest';

import { createEditorService } from '../../../src/capabilities/editor/editor.js';
import type {
  EditorCapability,
  OpenTextDocument,
  ResourceUri,
  TextRange,
} from '../../../src/foundation/platform/ports.js';

/**
 * A stand-in for `vscode.window.activeTextEditor`, the documents VS Code has
 * loaded, and the text models behind them.
 *
 * Deliberately built a different way than the fake: a document here is a class
 * that splits its text into lines and the positions are real classes with
 * `instanceof`, which is how VS Code actually models it — the fake keeps a flat
 * string per document and computes offsets. Two implementations that disagree
 * cannot both pass this suite, which is the point: a helper shared by both
 * sides would let one wrong idea satisfy the suite twice and prove nothing.
 *
 * The classes matter beyond style. `TextEditorEdit.replace` validates with
 * `instanceof Range`, so this stand-in throws on a plain object exactly as the
 * real API does — that is what proves the adapter converts.
 */
const vscodeMock = vi.hoisted(() => {
  // Fields are declared and assigned rather than declared as constructor
  // parameters: `erasableSyntaxOnly` is on repo-wide, and parameter properties
  // are not erasable.
  class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number) {
      this.line = line;
      this.character = character;
    }
  }
  class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position, end: Position) {
      this.start = start;
      this.end = end;
    }
  }
  class Selection extends Range {
    readonly anchor: Position;
    readonly active: Position;
    constructor(anchor: Position, active: Position) {
      // A real Selection orders start/end however the user dragged; anchor and
      // active keep the direction. Modelling that here is what makes the
      // right-to-left case a genuine check rather than a restatement.
      const forwards =
        anchor.line < active.line ||
        (anchor.line === active.line && anchor.character <= active.character);
      super(forwards ? anchor : active, forwards ? active : anchor);
      this.anchor = anchor;
      this.active = active;
    }
  }

  interface Edit {
    readonly range: Range;
    readonly text: string;
  }

  /** A URI as the stand-in keeps it. The adapter only ever hands it back. */
  interface MockUri {
    readonly scheme: string;
    readonly path: string;
    readonly fsPath: string;
    toString(): string;
  }

  const uriOf = (raw: string): MockUri => {
    const colon = raw.indexOf(':');
    const scheme = raw.slice(0, colon);
    // Whatever follows `scheme://authority`, or `scheme:` when there is none.
    const path = raw.slice(colon + 1).replace(/^\/\/[^/]*/, '');
    return { scheme, path, fsPath: path, toString: () => raw };
  };

  /**
   * The lines of a text with the offset each begins at.
   *
   * All three terminators, matching VS Code's own piece tree — a model that
   * split on `\n` alone would agree for LF and CRLF documents and disagree on
   * anything containing a bare carriage return. Derived with a regex split
   * rather than the char-by-char scan `buildLineStartOffsets` uses, so the two
   * sides of this suite reach the same answer by different routes.
   */
  const linesOf = (text: string): { readonly body: string; readonly start: number }[] => {
    const out: { body: string; start: number }[] = [];
    let start = 0;
    const terminators = /\r\n|\n|\r/g;
    for (const match of text.matchAll(terminators)) {
      out.push({ body: text.slice(start, match.index), start });
      start = match.index + match[0].length;
    }
    out.push({ body: text.slice(start), start });
    return out;
  };

  const offsetIn = (text: string, at: Position): number => {
    const table = linesOf(text);
    const line = Math.max(0, Math.min(at.line, table.length - 1));
    const start = table[line]?.start ?? 0;
    return Math.max(0, Math.min(start + at.character, text.length));
  };

  const isBefore = (a: Position, b: Position): boolean =>
    a.line < b.line || (a.line === b.line && a.character < b.character);

  /**
   * VS Code's order for a batch: by where a range ends, then where it starts,
   * then by position in the batch. Its text buffer sorts with exactly this
   * before it looks for overlaps and before it applies anything.
   */
  const inBufferOrder = (edits: readonly Edit[]): Edit[] =>
    edits
      .map((edit, index) => ({ edit, index }))
      .sort(
        (a, b) =>
          a.edit.range.end.line - b.edit.range.end.line ||
          a.edit.range.end.character - b.edit.range.end.character ||
          a.edit.range.start.line - b.edit.range.start.line ||
          a.edit.range.start.character - b.edit.range.start.character ||
          a.index - b.index
      )
      .map(({ edit }) => edit);

  /** A range that starts before the one ordered ahead of it has ended. */
  const overlaps = (ordered: readonly Edit[]): boolean =>
    ordered.some((edit, index) => {
      const previous = ordered[index - 1];
      return previous !== undefined && isBefore(edit.range.start, previous.range.end);
    });

  /**
   * One text model, as `vscode.TextDocument` presents it. VS Code keeps a
   * single object per open document, so this one is kept too and never
   * rebuilt: that identity is part of what the adapter has to carry.
   */
  class TextDocument {
    readonly uri: MockUri;
    languageId: string;
    /** The document text, terminators and all. */
    text: string;
    version = 1;
    isDirty: boolean;
    isClosed = false;
    constructor(uri: MockUri, text: string, languageId: string, isDirty: boolean) {
      this.uri = uri;
      this.text = text;
      this.languageId = languageId;
      this.isDirty = isDirty;
    }
    get isUntitled(): boolean {
      return this.uri.scheme === 'untitled';
    }
    get lineCount(): number {
      return linesOf(this.text).length;
    }
    getText(range?: Range): string {
      if (range === undefined) {
        return this.text;
      }
      if (!(range instanceof Range)) {
        throw new Error('Unrecognized location');
      }
      return this.text.slice(offsetIn(this.text, range.start), offsetIn(this.text, range.end));
    }
    lineAt(line: number): { text: string; range: Range } {
      const body = linesOf(this.text)[line]?.body ?? '';
      return {
        text: body,
        range: new Range(new Position(line, 0), new Position(line, body.length)),
      };
    }
    getWordRangeAtPosition(at: Position, pattern?: RegExp): Range | undefined {
      const body = linesOf(this.text)[at.line]?.body;
      if (body === undefined) {
        return undefined;
      }
      const source = pattern ?? /[A-Za-z0-9_]+/;
      const scanner = new RegExp(source.source, `${source.flags.replace('g', '')}g`);
      let match = scanner.exec(body);
      while (match !== null) {
        const from = match.index;
        const to = from + match[0].length;
        if (at.character >= from && at.character <= to) {
          return new Range(new Position(at.line, from), new Position(at.line, to));
        }
        match = scanner.exec(body);
      }
      return undefined;
    }
  }

  const state = {
    /** Every loaded document, in the order VS Code would list them. */
    documents: [] as TextDocument[],
    /** The focused editor, or undefined when none is. */
    active: undefined as TextEditor | undefined,
    revealed: [] as Range[],
    refuseNext: false,
    editCalls: 0,
    undoStops: [] as [boolean, boolean][],
    /** What `showTextDocument` and `openTextDocument` were called with. */
    shown: [] as { readonly uri: unknown; readonly options: unknown }[],
    created: [] as unknown[],
    untitled: 0,
  };

  /** One editor on one document, as `vscode.TextEditor` presents it. */
  class TextEditor {
    readonly document: TextDocument;
    picked: Selection[];
    constructor(document: TextDocument, selections: Selection[]) {
      this.document = document;
      this.picked = selections;
    }
    get selections(): Selection[] {
      return this.picked;
    }
    set selections(next: Selection[]) {
      for (const selection of next) {
        if (!(selection instanceof Selection)) {
          throw new Error('Unrecognized selection');
        }
      }
      this.picked = next;
    }
    edit(
      build: (builder: unknown) => void,
      options?: { undoStopBefore: boolean; undoStopAfter: boolean }
    ): Promise<boolean> {
      state.editCalls += 1;
      state.undoStops.push([options?.undoStopBefore ?? true, options?.undoStopAfter ?? true]);
      const pending: Edit[] = [];
      build({
        replace(range: Range, value: string): void {
          // The real builder rejects anything that is not one of its classes.
          if (!(range instanceof Range)) {
            throw new Error('Unrecognized location');
          }
          pending.push({ range, text: value });
        },
      });
      // The extension host checks the finished builder before it asks the
      // window to apply anything, so an overlapping batch is rejected whether
      // or not the window would have refused it.
      const ordered = inBufferOrder(pending);
      if (overlaps(ordered)) {
        return Promise.reject(new Error('Overlapping ranges are not allowed!'));
      }
      if (state.refuseNext) {
        state.refuseNext = false;
        return Promise.resolve(false);
      }
      // Resolve every range against the document as it stands, then rebuild in
      // one forward pass -- a different route to the same "the batch sees the
      // original document" rule the fake reaches by applying from the end.
      const source = this.document.text;
      let out = '';
      let cursor = 0;
      let changed = false;
      for (const edit of ordered) {
        const from = offsetIn(source, edit.range.start);
        const to = offsetIn(source, edit.range.end);
        // Nothing replaced by nothing is not a change, and the text buffer
        // drops it before the model's version moves.
        changed ||= from !== to || edit.text.length > 0;
        out += source.slice(cursor, from) + edit.text;
        cursor = to;
      }
      out += source.slice(cursor);
      if (changed) {
        this.document.text = out;
        this.document.version += 1;
        this.document.isDirty = true;
      }
      return Promise.resolve(true);
    }
    revealRange(range: Range): void {
      if (!(range instanceof Range)) {
        throw new Error('Unrecognized location');
      }
      state.revealed.push(range);
    }
  }

  const findDocument = (uri: { toString(): string }): TextDocument | undefined =>
    state.documents.find((document) => document.uri.toString() === uri.toString());

  const cannotOpen = (uri: { toString(): string }): Error =>
    new Error(`cannot open ${uri.toString()}. Detail: Unable to read file`);

  const workspaceEdits: unknown[] = [];
  class WorkspaceEdit {
    readonly entries: { uri: unknown; range: Range; text: string; metadata: unknown }[] = [];
    replace(uri: unknown, range: Range, newText: string, metadata?: unknown): void {
      if (!(range instanceof Range)) {
        throw new Error('Unrecognized location');
      }
      this.entries.push({ uri, range, text: newText, metadata });
    }
  }

  /** Loads a document without an editor on it. */
  const load = (raw: string, text: string, languageId = 'typescript'): TextDocument => {
    const document = new TextDocument(uriOf(raw), text, languageId, false);
    state.documents.push(document);
    return document;
  };

  /** Puts the focus on a document's editor, with the cursor at the start unless told. */
  const focus = (document: TextDocument, selections?: Selection[]): TextEditor => {
    const editor = new TextEditor(
      document,
      selections ?? [new Selection(new Position(0, 0), new Position(0, 0))]
    );
    state.active = editor;
    return editor;
  };

  return {
    state,
    workspaceEdits,
    uriOf,
    load,
    focus,
    /** Starts over with nothing loaded. */
    reset: (): void => {
      state.documents.length = 0;
      state.active = undefined;
      state.revealed.length = 0;
      state.refuseNext = false;
      state.shown.length = 0;
      state.created.length = 0;
      state.untitled = 0;
    },
    /** Starts over with one document, and its editor focused. */
    openOnly: (text: string, selections?: Selection[]): TextDocument => {
      state.documents.length = 0;
      state.revealed.length = 0;
      const document = load('file:///workspace/sample.ts', text);
      focus(document, selections);
      return document;
    },
    /** What VS Code does when it lets go of a document. */
    unload: (document: TextDocument): void => {
      state.documents.splice(state.documents.indexOf(document), 1);
      document.isClosed = true;
      if (state.active?.document === document) {
        state.active = undefined;
      }
    },
    findDocument,
    module: {
      Position,
      Range,
      Selection,
      WorkspaceEdit,
      ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2 },
      window: {
        get activeTextEditor(): TextEditor | undefined {
          return state.active;
        },
        showTextDocument(
          uri: { toString(): string },
          options: { selection?: unknown } = {}
        ): Promise<TextEditor> {
          state.shown.push({ uri, options });
          const document = findDocument(uri);
          if (document === undefined) {
            return Promise.reject(cannotOpen(uri));
          }
          let selections: Selection[] | undefined;
          if (options.selection !== undefined) {
            // The real API takes one of its own classes here too.
            if (!(options.selection instanceof Range)) {
              return Promise.reject(new Error('Unrecognized location'));
            }
            selections = [new Selection(options.selection.start, options.selection.end)];
          }
          return Promise.resolve(focus(document, selections));
        },
      },
      workspace: {
        get textDocuments(): readonly TextDocument[] {
          return state.documents;
        },
        openTextDocument(
          target: { toString(): string; scheme?: string; content?: string; language?: string } = {}
        ): Promise<TextDocument> {
          if (typeof target.scheme === 'string') {
            const found = findDocument(target);
            return found === undefined
              ? Promise.reject(cannotOpen(target))
              : Promise.resolve(found);
          }
          state.created.push(target);
          state.untitled += 1;
          // VS Code marks a document made this way unsaved from the start.
          const document = new TextDocument(
            uriOf(`untitled:Untitled-${String(state.untitled)}`),
            target.content ?? '',
            target.language ?? 'plaintext',
            true
          );
          state.documents.push(document);
          return Promise.resolve(document);
        },
        applyEdit(edit: WorkspaceEdit, options?: unknown): Promise<boolean> {
          workspaceEdits.push({ entries: edit.entries, options });
          return Promise.resolve(true);
        },
      },
    },
  };
});

vi.mock('vscode', () => vscodeMock.module);

const { createVSCodeEditorCapability } = await import('../../../src/vscode/capabilities/editor.js');
const { createFakeEditor } = await import('../../../src/testing/fakes/fake-editor.js');

const at = (line: number, character: number): { line: number; character: number } => ({
  line,
  character,
});
const span = (
  startLine: number,
  startCharacter: number,
  endLine: number,
  endCharacter: number
): TextRange => ({ start: at(startLine, startCharacter), end: at(endLine, endCharacter) });

/**
 * One document carrying all three line terminators, which is where line
 * arithmetic written against a single newline goes wrong.
 *
 * Built from char codes rather than written literally: a raw CR in a source
 * file is invisible in review, and the first formatter to touch the file
 * rewrites it into something that no longer tests anything.
 */
const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const MIXED_TERMINATORS = `alpha${CR}beta${CR}${LF}gamma${LF}delta`;

/** Where `open` puts its document, in both implementations. */
const SAMPLE = 'file:///workspace/sample.ts';
/** A second document for the cases that need one. */
const NOTES = 'file:///workspace/notes.md';

/** Everything a test needs to drive one implementation of the port. */
interface Harness {
  readonly capability: EditorCapability;
  /** Starts over with one document, at {@link SAMPLE}, and its editor focused. */
  open(text: string, selections?: readonly TextRange[]): void;
  close(): void;
  text(): string;
  revealed(): readonly TextRange[];
  /** A URI as this implementation's platform hands one over. */
  uri(raw: string): ResourceUri;
  /** Loads another document, with no editor on it. */
  load(uri: string, text: string, languageId: string): void;
  /** Lets go of a document, as the editor does once nothing holds it. */
  unload(uri: string): void;
  /** Marks a document saved, as the editor does once it has written it. */
  save(uri: string): void;
  /** Changes the language of an open document. */
  setLanguage(uri: string, languageId: string): void;
}

/** The loaded document at a URI, or a failure that says which one was missing. */
function documentAt(capability: EditorCapability, uri: string): OpenTextDocument {
  const found = capability.documents().find((document) => document.uri.toString() === uri);
  if (found === undefined) {
    throw new Error(`expected a loaded document at ${uri}`);
  }
  return found;
}

/**
 * One suite, run against every implementation of the port. A fake that drifts
 * from the adapter fails here.
 */
function describeEditorCapability(name: string, makeHarness: () => Harness): void {
  describe(name, () => {
    it('reports no active editor when none is open', () => {
      const harness = makeHarness();
      harness.close();

      expect(harness.capability.active).toBeUndefined();
    });

    it('describes the open document', () => {
      const harness = makeHarness();
      harness.open('one\ntwo\nthree');

      const active = harness.capability.active;
      expect(active?.languageId).toBe('typescript');
      expect(active?.lineCount).toBe(3);
      expect(active?.uri.fsPath).toBe('/workspace/sample.ts');
    });

    it('returns the whole text, and a span of it', () => {
      const harness = makeHarness();
      harness.open('one\ntwo\nthree');

      expect(harness.capability.active?.getText()).toBe('one\ntwo\nthree');
      expect(harness.capability.active?.getText(span(1, 0, 1, 3))).toBe('two');
      expect(harness.capability.active?.getText(span(0, 1, 2, 2))).toBe('ne\ntwo\nth');
    });

    it('reads the new line count from a captured editor after an edit', async () => {
      const harness = makeHarness();
      harness.open('one');
      const active = harness.capability.active;
      await active?.applyEdits([{ range: span(0, 3, 0, 3), text: '\ntwo' }]);
      expect(active?.lineCount).toBe(2);
    });

    it('gives a line range that stops before the terminator', () => {
      const harness = makeHarness();
      harness.open('one\ntwo\nthree');

      expect(harness.capability.active?.lineRange(1)).toEqual(span(1, 0, 1, 3));
      expect(harness.capability.active?.lineRange(2)).toEqual(span(2, 0, 2, 5));
    });

    it('has no range for a line outside the document', () => {
      const harness = makeHarness();
      harness.open('one\ntwo');

      expect(harness.capability.active?.lineRange(2)).toBeUndefined();
      expect(harness.capability.active?.lineRange(-1)).toBeUndefined();
    });

    it('finds the word at a position', () => {
      const harness = makeHarness();
      harness.open('const value = 1;');

      expect(harness.capability.active?.wordRangeAt(at(0, 8))).toEqual(span(0, 6, 0, 11));
    });

    it('counts a position at either edge of a word as on it', () => {
      const harness = makeHarness();
      harness.open('const value = 1;');

      expect(harness.capability.active?.wordRangeAt(at(0, 6))).toEqual(span(0, 6, 0, 11));
      expect(harness.capability.active?.wordRangeAt(at(0, 11))).toEqual(span(0, 6, 0, 11));
    });

    it('honours a custom word pattern', () => {
      const harness = makeHarness();
      harness.open('use kebab-case-name here');

      expect(harness.capability.active?.wordRangeAt(at(0, 8), /[\w-]+/)).toEqual(span(0, 4, 0, 19));
    });

    it('has no word range where there is no word', () => {
      const harness = makeHarness();
      harness.open('a   b');

      expect(harness.capability.active?.wordRangeAt(at(0, 2))).toBeUndefined();
    });

    it('applies a single replacement', async () => {
      const harness = makeHarness();
      harness.open('hello world');

      await expect(
        harness.capability.active?.applyEdits([{ range: span(0, 0, 0, 5), text: 'goodbye' }])
      ).resolves.toBe(true);

      expect(harness.text()).toBe('goodbye world');
    });

    it('resolves a batch against the document as it was', async () => {
      const harness = makeHarness();
      harness.open('aaa bbb ccc');

      await harness.capability.active?.applyEdits([
        { range: span(0, 0, 0, 3), text: 'xxxxxx' },
        { range: span(0, 8, 0, 11), text: 'y' },
      ]);

      expect(harness.text()).toBe('xxxxxx bbb y');
    });

    it('lands edits that meet at one position in the order they were given', async () => {
      const harness = makeHarness();
      harness.open('abcdef');

      await expect(
        harness.capability.active?.applyEdits([
          { range: span(0, 0, 0, 0), text: 'A' },
          { range: span(0, 0, 0, 0), text: 'B' },
          { range: span(0, 2, 0, 2), text: '<' },
          { range: span(0, 2, 0, 4), text: 'X' },
          { range: span(0, 4, 0, 4), text: '>' },
        ])
      ).resolves.toBe(true);

      expect(harness.text()).toBe('ABab<X>ef');
    });

    it('puts an insert at the start of a replaced span before the replacement, wherever it sits in the batch', async () => {
      const harness = makeHarness();
      harness.open('abcdef');

      await harness.capability.active?.applyEdits([
        { range: span(0, 2, 0, 4), text: 'X' },
        { range: span(0, 2, 0, 2), text: '<' },
      ]);

      expect(harness.text()).toBe('ab<Xef');
    });

    it('rejects a batch whose ranges overlap, and applies none of it', async () => {
      const harness = makeHarness();
      harness.open('abcdef');

      await expect(
        harness.capability.active?.applyEdits([
          { range: span(0, 0, 0, 3), text: 'X' },
          // An insert inside the span the first edit replaces.
          { range: span(0, 1, 0, 1), text: 'Y' },
        ])
      ).rejects.toThrow('Overlapping ranges are not allowed!');

      expect(harness.text()).toBe('abcdef');
    });

    it('treats an empty replacement as a deletion', async () => {
      const harness = makeHarness();
      harness.open('hello world');

      await harness.capability.active?.applyEdits([{ range: span(0, 5, 0, 11), text: '' }]);

      expect(harness.text()).toBe('hello');
    });

    it('accepts an empty batch without touching the document', async () => {
      const harness = makeHarness();
      harness.open('unchanged');

      await expect(harness.capability.active?.applyEdits([])).resolves.toBe(true);

      expect(harness.text()).toBe('unchanged');
    });

    it('edits across a line break', async () => {
      const harness = makeHarness();
      harness.open('one\ntwo\nthree');

      await harness.capability.active?.applyEdits([{ range: span(0, 1, 2, 2), text: '-' }]);

      expect(harness.text()).toBe('o-ree');
    });

    it('replaces the selections and reads them back', () => {
      const harness = makeHarness();
      harness.open('one\ntwo\nthree');

      harness.capability.active?.select([span(1, 0, 1, 3), span(2, 0, 2, 5)]);

      expect(harness.capability.active?.selections).toEqual([span(1, 0, 1, 3), span(2, 0, 2, 5)]);
    });

    it('ignores an empty selection list rather than leaving the editor with none', () => {
      const harness = makeHarness();
      harness.open('one', [span(0, 0, 0, 3)]);

      harness.capability.active?.select([]);

      expect(harness.capability.active?.selections).toEqual([span(0, 0, 0, 3)]);
    });

    it('orders a right-to-left selection', () => {
      // vscode.Selection.start/end are ordered however the user dragged. A
      // fake that stored it as given would let code pass here and misbehave
      // against the real editor.
      const harness = makeHarness();
      harness.open('hello world', [span(0, 5, 0, 0)]);

      expect(harness.capability.active?.selections[0]).toEqual(span(0, 0, 0, 5));
      expect(harness.capability.active?.getText(span(0, 0, 0, 5))).toBe('hello');
    });

    it.each([
      { selection: span(0, 1, 1, 2), line: 'two', word: 'two', inserted: 'one\ntw!o' },
      { selection: span(1, 2, 0, 1), line: 'one', word: 'one', inserted: 'o!ne\ntwo' },
    ])('follows the active end of a selection on line "$line"', async (example) => {
      const harness = makeHarness();
      harness.open('one\ntwo', [example.selection]);
      const editor = createEditorService(harness.capability).active;
      expect(editor?.currentLine()).toBe(example.line);
      expect(editor?.selectWord()).toBe(true);
      expect(editor?.selectedText()).toBe(example.word);
      editor?.select(example.selection);
      await editor?.insertAtCursor('!');
      expect(harness.text()).toBe(example.inserted);
    });

    it('agrees with the document across CR-only, CRLF and LF breaks', () => {
      // Three terminator styles in one file, which is where line
      // arithmetic written against a single newline goes wrong. Every
      // line's range still has to land on its own text.
      const harness = makeHarness();
      harness.open(MIXED_TERMINATORS);

      const active = harness.capability.active;
      const lines = [0, 1, 2, 3].map((line) => {
        const range = active?.lineRange(line);
        return range === undefined ? undefined : active?.getText(range);
      });

      expect(lines).toEqual(['alpha', 'beta', 'gamma', 'delta']);
    });

    it('stops assembling a cross-file edit once the caller gives up', async () => {
      const harness = makeHarness();
      const uri = {
        scheme: 'file',
        path: '/a.ts',
        fsPath: '/a.ts',
        toString: () => 'file:///a.ts',
      };
      const controller = new AbortController();
      controller.abort();

      await expect(
        harness.capability.applyWorkspaceEdit([{ uri, range: span(0, 0, 0, 1), text: 'x' }], {
          signal: controller.signal,
        })
      ).rejects.toThrow();
    });

    it('reveals a span', () => {
      const harness = makeHarness();
      harness.open('one\ntwo');

      harness.capability.active?.reveal(span(1, 0, 1, 3));

      expect(harness.revealed()).toEqual([span(1, 0, 1, 3)]);
    });

    describe('documents', () => {
      it('lists every loaded document, shown or not, in the order they were loaded', () => {
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, '# Notes', 'markdown');

        expect(
          harness.capability
            .documents()
            .map((document) => [document.uri.toString(), document.languageId])
        ).toEqual([
          [SAMPLE, 'typescript'],
          [NOTES, 'markdown'],
        ]);
      });

      it('lists nothing when nothing is loaded', () => {
        const harness = makeHarness();
        harness.close();

        expect(harness.capability.documents()).toEqual([]);
      });

      it('describes a document as it was opened', () => {
        const harness = makeHarness();
        harness.open('one\ntwo');

        const document = documentAt(harness.capability, SAMPLE);
        expect({
          version: document.version,
          isDirty: document.isDirty,
          isUntitled: document.isUntitled,
          isClosed: document.isClosed,
          lineCount: document.lineCount,
        }).toEqual({
          version: 1,
          isDirty: false,
          isUntitled: false,
          isClosed: false,
          lineCount: 2,
        });
        expect(document.getText()).toBe('one\ntwo');
        expect(document.getText(span(1, 0, 1, 3))).toBe('two');
        expect(document.lineRange(1)).toEqual(span(1, 0, 1, 3));
        expect(document.lineRange(2)).toBeUndefined();
        expect(document.lineRange(-1)).toBeUndefined();
      });

      it('gives one object per document, however it is reached', async () => {
        const harness = makeHarness();
        harness.open('one');
        const { capability } = harness;

        const document = capability.active?.document;

        // `toBe` throughout: the point is that it is the same value, so a
        // caller can compare documents with `===` or key a Map on one. An
        // implementation that wrapped afresh on every read would still satisfy
        // `toEqual`.
        expect(document).toBeDefined();
        expect(capability.active?.document).toBe(document);
        expect(capability.documents()[0]).toBe(document);
        await expect(capability.openDocument(harness.uri(SAMPLE))).resolves.toBe(document);
        expect((await capability.showDocument(harness.uri(SAMPLE))).document).toBe(document);
      });

      it('reads through a reference taken before the document changed', async () => {
        const harness = makeHarness();
        harness.open('one');
        const document = documentAt(harness.capability, SAMPLE);

        await harness.capability.active?.applyEdits([{ range: span(0, 3, 0, 3), text: '\ntwo' }]);

        expect(document.getText()).toBe('one\ntwo');
        expect(document.lineCount).toBe(2);
      });

      it('moves the version by one for a batch, however many replacements it carries', async () => {
        const harness = makeHarness();
        harness.open('aaa bbb');
        const document = documentAt(harness.capability, SAMPLE);

        await harness.capability.active?.applyEdits([
          { range: span(0, 0, 0, 3), text: 'x' },
          { range: span(0, 4, 0, 7), text: 'y' },
        ]);

        expect(document.version).toBe(2);
        expect(document.isDirty).toBe(true);
      });

      it('leaves the version and the saved state alone for a batch that changes nothing', async () => {
        const harness = makeHarness();
        harness.open('unchanged');
        const document = documentAt(harness.capability, SAMPLE);

        await harness.capability.active?.applyEdits([]);
        // Nothing replaced by nothing is accepted, and is not a change: code
        // that waits for the version to move after such a batch waits forever.
        await expect(
          harness.capability.active?.applyEdits([{ range: span(0, 2, 0, 2), text: '' }])
        ).resolves.toBe(true);

        expect(document.version).toBe(1);
        expect(document.isDirty).toBe(false);
      });

      it('reports a document saved once the editor has written it, at the same version', async () => {
        const harness = makeHarness();
        harness.open('one');
        const document = documentAt(harness.capability, SAMPLE);
        await harness.capability.active?.applyEdits([{ range: span(0, 0, 0, 0), text: '!' }]);

        harness.save(SAMPLE);

        expect(document.isDirty).toBe(false);
        expect(document.version).toBe(2);
      });

      it('reads a language changed while the document is open, on the same object', () => {
        const harness = makeHarness();
        harness.open('one');
        const document = documentAt(harness.capability, SAMPLE);
        const editor = harness.capability.active;

        harness.setLanguage(SAMPLE, 'markdown');

        expect(document.languageId).toBe('markdown');
        // A handler that held the editor across the change reads the new one too.
        expect(editor?.languageId).toBe('markdown');
        expect(documentAt(harness.capability, SAMPLE)).toBe(document);
      });

      it('marks a document closed on the reference a caller still holds', () => {
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, '# Notes', 'markdown');
        const notes = documentAt(harness.capability, NOTES);

        harness.unload(NOTES);

        expect(notes.isClosed).toBe(true);
        expect(harness.capability.documents().map((document) => document.uri.toString())).toEqual([
          SAMPLE,
        ]);
      });

      it('gives a new object when a closed document is loaded again', () => {
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, '# Notes', 'markdown');
        const notes = documentAt(harness.capability, NOTES);
        harness.unload(NOTES);

        harness.load(NOTES, '# Notes, again', 'markdown');

        const again = documentAt(harness.capability, NOTES);
        expect(again).not.toBe(notes);
        expect(again.getText()).toBe('# Notes, again');
        expect(again.isClosed).toBe(false);
        // The old reference stays what it was: closed, and not brought back.
        expect(notes.isClosed).toBe(true);
      });

      it('opens a document that is already loaded, without showing it', async () => {
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, '# Notes', 'markdown');

        const opened = await harness.capability.openDocument(harness.uri(NOTES));

        expect(opened).toBe(documentAt(harness.capability, NOTES));
        expect(harness.capability.documents()).toHaveLength(2);
        expect(harness.capability.active?.document.uri.toString()).toBe(SAMPLE);
      });

      it('rejects for a resource it cannot read, naming it', async () => {
        const harness = makeHarness();
        harness.open('one');

        await expect(
          harness.capability.openDocument(harness.uri('file:///workspace/missing.ts'))
        ).rejects.toThrow('cannot open file:///workspace/missing.ts');
      });

      it('creates an untitled document that starts unsaved, without showing it', async () => {
        const harness = makeHarness();
        harness.open('one');

        const created = await harness.capability.openDocument({
          content: 'draft',
          languageId: 'markdown',
        });

        expect({
          scheme: created.uri.scheme,
          isUntitled: created.isUntitled,
          isDirty: created.isDirty,
          version: created.version,
          languageId: created.languageId,
          text: created.getText(),
        }).toEqual({
          scheme: 'untitled',
          isUntitled: true,
          isDirty: true,
          version: 1,
          languageId: 'markdown',
          text: 'draft',
        });
        expect(harness.capability.documents()).toContain(created);
        expect(harness.capability.active?.document.uri.toString()).toBe(SAMPLE);
      });

      it('creates a separate, empty document each time nothing is asked for', async () => {
        const harness = makeHarness();
        harness.close();

        const first = await harness.capability.openDocument({});
        const second = await harness.capability.openDocument({});

        expect(first).not.toBe(second);
        expect(first.uri.toString()).not.toBe(second.uri.toString());
        expect(first.getText()).toBe('');
        // Unsaved even though it is empty: the editor marks a document made
        // this way so, whatever it holds.
        expect(first.isDirty).toBe(true);
      });

      it('shows the document at a URI: its editor becomes the active one', async () => {
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, 'two\nlines', 'markdown');
        const notes = documentAt(harness.capability, NOTES);

        const editor = await harness.capability.showDocument(harness.uri(NOTES));

        expect(editor.document).toBe(notes);
        expect(editor.getText()).toBe('two\nlines');
        expect(harness.capability.active?.document).toBe(notes);
      });

      it('selects what it was asked to once the document is shown', async () => {
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, 'two\nlines', 'markdown');

        const editor = await harness.capability.showDocument(harness.uri(NOTES), {
          selection: span(1, 0, 1, 5),
        });

        expect(editor.selections).toEqual([span(1, 0, 1, 5)]);
        expect(harness.capability.active?.selections).toEqual([span(1, 0, 1, 5)]);
      });

      it('makes the shown editor the active one even when asked to leave the focus alone', async () => {
        // `preserveFocus` keeps the keyboard where it was. The shown editor is
        // still the one reported as active, so code that reads the active
        // editor straight after sees the document it just showed.
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, '# Notes', 'markdown');

        await harness.capability.showDocument(harness.uri(NOTES), { preserveFocus: true });

        expect(harness.capability.active?.document).toBe(documentAt(harness.capability, NOTES));
      });

      it('shows what is open at the URI now, not the document that was there before', async () => {
        // The URI a closed document leaves behind still names its place, and
        // what is there now is what appears.
        const harness = makeHarness();
        harness.open('one');
        harness.load(NOTES, '# Notes', 'markdown');
        const closed = documentAt(harness.capability, NOTES);
        harness.unload(NOTES);
        harness.load(NOTES, '# Notes, again', 'markdown');

        const editor = await harness.capability.showDocument(closed.uri);

        expect(editor.document).toBe(documentAt(harness.capability, NOTES));
        expect(editor.document).not.toBe(closed);
        expect(editor.getText()).toBe('# Notes, again');
      });

      it('rejects when there is nothing to show at the URI, naming it', async () => {
        const harness = makeHarness();
        harness.open('one');

        await expect(
          harness.capability.showDocument(harness.uri('file:///workspace/missing.ts'))
        ).rejects.toThrow('cannot open file:///workspace/missing.ts');
        expect(harness.capability.active?.document.uri.toString()).toBe(SAMPLE);
      });
    });
  });
}

describe('EditorCapability contract', () => {
  describeEditorCapability('FakeEditor', () => {
    const capability = createFakeEditor();
    return {
      capability,
      open: (text, selections) => {
        capability._open({ text, ...(selections === undefined ? {} : { selections }) });
      },
      close: () => {
        capability._close();
      },
      text: () => capability._text(),
      revealed: () => capability.revealed,
      // The port asks a URI for its scheme, its path and its text and nothing
      // else, so a plain record is as much of one as the fake ever sees.
      uri: (raw) => ({
        scheme: raw.slice(0, raw.indexOf(':')),
        path: new URL(raw).pathname,
        toString: () => raw,
      }),
      load: (uri, text, languageId) => {
        capability._open({ uri, text, languageId, show: false });
      },
      unload: (uri) => {
        capability._close(uri);
      },
      save: (uri) => {
        capability._save(uri);
      },
      setLanguage: (uri, languageId) => {
        capability._setLanguage(languageId, uri);
      },
    };
  });

  describeEditorCapability('VS Code adapter', () => {
    // The stand-in is one module-wide window, so every case starts it empty.
    vscodeMock.reset();
    const capability = createVSCodeEditorCapability();
    const loaded = (uri: string): ReturnType<typeof vscodeMock.load> => {
      const document = vscodeMock.findDocument({ toString: () => uri });
      if (document === undefined) {
        throw new Error(`the stand-in has no document at ${uri}`);
      }
      return document;
    };
    return {
      capability,
      open: (text, selections) => {
        vscodeMock.openOnly(
          text,
          selections?.map(
            (range) =>
              new vscodeMock.module.Selection(
                new vscodeMock.module.Position(range.start.line, range.start.character),
                new vscodeMock.module.Position(range.end.line, range.end.character)
              )
          )
        );
      },
      close: () => {
        vscodeMock.reset();
      },
      text: () => vscodeMock.state.active?.document.text ?? '',
      revealed: () =>
        vscodeMock.state.revealed.map((range) => ({
          start: { line: range.start.line, character: range.start.character },
          end: { line: range.end.line, character: range.end.character },
        })),
      uri: (raw) => vscodeMock.uriOf(raw),
      load: (uri, text, languageId) => {
        vscodeMock.load(uri, text, languageId);
      },
      unload: (uri) => {
        vscodeMock.unload(loaded(uri));
      },
      save: (uri) => {
        loaded(uri).isDirty = false;
      },
      // VS Code changes the language in place: the same `TextDocument` object
      // reads the new id afterwards.
      setLanguage: (uri, languageId) => {
        loaded(uri).languageId = languageId;
      },
    };
  });
});

describe('the VS Code adapter converts at the boundary', () => {
  it('hands the edit builder real Range instances', async () => {
    // The stand-in throws on a plain object, exactly as TextEditorEdit does, so
    // this passing *is* the proof that the adapter converts rather than passing
    // the port's plain data straight through.
    vscodeMock.openOnly('hello');

    await expect(
      createVSCodeEditorCapability().active?.applyEdits([{ range: span(0, 0, 0, 5), text: 'bye' }])
    ).resolves.toBe(true);
  });

  it('returns plain data, not the platform objects', () => {
    vscodeMock.openOnly('one\ntwo');

    const range = createVSCodeEditorCapability().active?.lineRange(1);

    // A structural compare would pass against a vscode.Range too; the point is
    // that nothing carrying platform identity crosses the port.
    expect(range).toEqual(span(1, 0, 1, 3));
    expect(range).not.toBeInstanceOf(vscodeMock.module.Range);
  });

  it('applies a batch in one call, its own undo step by default', async () => {
    vscodeMock.openOnly('aaa bbb');
    vscodeMock.state.editCalls = 0;
    vscodeMock.state.undoStops.length = 0;

    await createVSCodeEditorCapability().active?.applyEdits([
      { range: span(0, 0, 0, 3), text: 'x' },
      { range: span(0, 4, 0, 7), text: 'y' },
    ]);

    // One call is what makes a batch atomic: VS Code resolves every
    // replacement against the document as it was when the call started.
    expect(vscodeMock.state.editCalls).toBe(1);
    expect(vscodeMock.state.undoStops).toEqual([[true, true]]);
  });

  it('places the undo boundary where the caller asked', async () => {
    vscodeMock.openOnly('aaa bbb ccc');
    vscodeMock.state.undoStops.length = 0;
    const capability = createVSCodeEditorCapability();

    // What `editStages` emits: open, add, close. Together they are one step.
    await capability.active?.applyEdits([{ range: span(0, 0, 0, 3), text: 'x' }], {
      undoStop: 'before',
    });
    await capability.active?.applyEdits([{ range: span(0, 2, 0, 5), text: 'y' }], {
      undoStop: 'none',
    });
    await capability.active?.applyEdits([{ range: span(0, 4, 0, 6), text: 'z' }], {
      undoStop: 'after',
    });

    expect(vscodeMock.state.undoStops).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
  });

  it('sends both metadata fields or neither', async () => {
    vscodeMock.workspaceEdits.length = 0;
    const uri = { scheme: 'file', path: '/a.ts', fsPath: '/a.ts', toString: () => 'file:///a.ts' };

    await createVSCodeEditorCapability().applyWorkspaceEdit([
      { uri, range: span(0, 0, 0, 1), text: 'x' },
    ]);
    await createVSCodeEditorCapability().applyWorkspaceEdit(
      [{ uri, range: span(0, 0, 0, 1), text: 'x' }],
      { label: 'Rename' }
    );

    const [plain, labelled] = vscodeMock.workspaceEdits as {
      entries: { metadata: unknown }[];
    }[];
    // VS Code rejects a metadata object missing either field.
    expect(plain?.entries[0]?.metadata).toBeUndefined();
    expect(labelled?.entries[0]?.metadata).toEqual({ label: 'Rename', needsConfirmation: false });
  });

  it('keeps the platform document behind the port, and its URI as it was', () => {
    const document = vscodeMock.openOnly('one\ntwo');

    const [wrapped] = createVSCodeEditorCapability().documents();

    // Not the platform's object: nothing above the port may come to lean on a
    // `TextDocument`, and what it returns is plain data like the editor's.
    expect(wrapped).not.toBe(document);
    expect(wrapped?.lineRange(1)).toEqual(span(1, 0, 1, 3));
    expect(wrapped?.lineRange(1)).not.toBeInstanceOf(vscodeMock.module.Range);
    // The URI is the exception, carried through as the very object VS Code
    // made, because that is what its APIs have to be handed back.
    expect(wrapped?.uri).toBe(document.uri);
  });

  it('gives one port document per platform document, whichever capability asks', () => {
    // A text editor command is handed an editor wrapped on its own path, not
    // through this capability. Its document still has to be the one `Editors`
    // gives, so the pairing cannot live inside one capability object.
    vscodeMock.openOnly('one');

    expect(createVSCodeEditorCapability().active?.document).toBe(
      createVSCodeEditorCapability().documents()[0]
    );
  });

  it("hands showTextDocument the document's own URI, a real Range and the platform's column", async () => {
    const document = vscodeMock.openOnly('one\ntwo');
    vscodeMock.state.shown.length = 0;
    const capability = createVSCodeEditorCapability();

    await capability.showDocument(documentAt(capability, SAMPLE).uri, {
      column: 'beside',
      preserveFocus: true,
      preview: false,
      selection: span(1, 0, 1, 3),
    });

    const [call] = vscodeMock.state.shown as {
      uri: unknown;
      options: { selection?: unknown };
    }[];
    expect(call?.uri).toBe(document.uri);
    // The stand-in rejects a plain object here as the real API does, so the
    // call resolving at all already says it was converted. Said outright too.
    expect(call?.options.selection).toBeInstanceOf(vscodeMock.module.Range);
    expect(call?.options).toEqual({
      viewColumn: vscodeMock.module.ViewColumn.Beside,
      preserveFocus: true,
      preview: false,
      selection: span(1, 0, 1, 3),
    });
  });

  it.each([
    { column: 'active', viewColumn: -1 },
    { column: 'beside', viewColumn: -2 },
    { column: 2, viewColumn: 2 },
  ] as const)(
    'names column $column to the platform as $viewColumn',
    async ({ column, viewColumn }) => {
      vscodeMock.openOnly('one');
      vscodeMock.state.shown.length = 0;
      const capability = createVSCodeEditorCapability();

      await capability.showDocument(documentAt(capability, SAMPLE).uri, { column });

      expect(vscodeMock.state.shown[0]?.options).toEqual({ viewColumn });
    }
  );

  it('sends showTextDocument no option the caller did not give', async () => {
    // What the caller left unsaid is VS Code's to decide, and for a preview tab
    // that means the user's own setting. An option filled in here would
    // overrule it for everyone.
    vscodeMock.openOnly('one');
    vscodeMock.state.shown.length = 0;
    const capability = createVSCodeEditorCapability();

    await capability.showDocument(documentAt(capability, SAMPLE).uri);

    expect(Object.keys(vscodeMock.state.shown[0]?.options as object)).toEqual([]);
  });

  it("creates an untitled document from only the fields it was given, under the platform's names", async () => {
    vscodeMock.reset();
    const capability = createVSCodeEditorCapability();

    await capability.openDocument({});
    await capability.openDocument({ content: 'draft' });
    await capability.openDocument({ languageId: 'json' });
    // Empty text is still text that was asked for.
    await capability.openDocument({ content: '', languageId: 'markdown' });

    expect(vscodeMock.state.created).toEqual([
      {},
      { content: 'draft' },
      { language: 'json' },
      { content: '', language: 'markdown' },
    ]);
    expect(vscodeMock.state.created.map((options) => Object.keys(options as object))).toEqual([
      [],
      ['content'],
      ['language'],
      ['content', 'language'],
    ]);
  });
});
