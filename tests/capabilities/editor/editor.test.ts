/**
 * Unit suite for the portable editor model against `FakeEditor`. It protects
 * active-editor freshness, UTF-16 position math, batch/transaction semantics,
 * selection helpers, undo grouping, the document model (one object per open
 * document, and loading or showing one by URI, by reference or from text), and
 * the events: what a listener is handed, and who ends a subscription.
 * Failures should be traced through `EditorService`/`ActiveEditor`/
 * `OpenDocument` before the real VS Code editor adapter. The order events
 * arrive in is the port's, and is pinned by its contract suite.
 */
import { describe, expect, it, vi } from 'vitest';

import { createEditorService, toActiveEditor } from '../../../src/capabilities/editor/editor.js';
import type {
  ActiveEditor,
  DocumentChange,
  EditorService,
  OpenDocument,
  SelectionChange,
} from '../../../src/capabilities/editor/editor.js';
import { createFakeEditor } from '../../../src/testing/fakes/fake-editor.js';
import type { FakeEditor } from '../../../src/testing/fakes/fake-editor.js';
import { fakeUri } from '../../../src/testing/fakes/fake-filewatcher.js';
import type { TextRange } from '../../../src/foundation/platform/ports.js';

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

/** Opens a document and returns the service's view of it plus the fake behind it. */
function open(
  text: string,
  selections?: readonly TextRange[]
): { editor: ActiveEditor; capability: FakeEditor } {
  const capability = createFakeEditor();
  capability._open({ text, ...(selections === undefined ? {} : { selections }) });
  const editor = createEditorService(capability).active;
  if (editor === undefined) {
    throw new Error('expected an active editor');
  }
  return { editor, capability };
}

describe('EditorService', () => {
  it('reports no active editor when none is open', () => {
    expect(createEditorService(createFakeEditor()).active).toBeUndefined();
  });

  it('re-resolves the active editor on every access', () => {
    // A handler awaits, the user switches files, and the next read has to see
    // the new document -- a captured editor would keep editing the old one.
    const capability = createFakeEditor();
    const editors = createEditorService(capability);
    capability._open({ text: 'first' });
    expect(editors.active?.text()).toBe('first');

    capability._open({ text: 'second' });
    expect(editors.active?.text()).toBe('second');

    capability._close();
    expect(editors.active).toBeUndefined();
  });
});

describe('reading', () => {
  it('returns the primary selection text, and empty when the cursor is a caret', () => {
    expect(open('hello world', [span(0, 0, 0, 5)]).editor.selectedText()).toBe('hello');
    expect(open('hello world', [span(0, 3, 0, 3)]).editor.selectedText()).toBe('');
  });

  it('returns every non-empty selection, skipping bare carets', () => {
    const { editor } = open('alpha beta gamma', [
      span(0, 0, 0, 5),
      span(0, 6, 0, 6),
      span(0, 11, 0, 16),
    ]);

    expect(editor.selectedTexts()).toEqual(['alpha', 'gamma']);
  });

  it('reads a line by number, and empty for one that does not exist', () => {
    const { editor } = open('one\ntwo\nthree');

    expect(editor.line(1)).toBe('two');
    expect(editor.line(2)).toBe('three');
    expect(editor.line(9)).toBe('');
    expect(editor.line(-1)).toBe('');
  });

  it('reads the line the cursor sits on', () => {
    expect(open('one\ntwo\nthree', [span(1, 1, 1, 1)]).editor.currentLine()).toBe('two');
  });

  it('reads text between two document offsets', () => {
    const { editor } = open('const value = 1;\nconst other = 2;');
    const text = editor.text();
    const index = text.indexOf('other');

    expect(editor.textOfOffsets(index, index + 5)).toBe('other');
  });

  it('describes where the document lives, and nothing for an untitled one', () => {
    const capability = createFakeEditor();
    capability._open({ text: '', uri: 'file:/workspace/a.ts' });
    expect(createEditorService(capability).active?.location()?.fsPath).toBe('/workspace/a.ts');

    capability._open({ text: '', uri: 'untitled:Untitled-1' });
    expect(createEditorService(capability).active?.location()).toBeUndefined();
  });
});

describe('editing', () => {
  it('replaces a span', async () => {
    const { editor, capability } = open('hello world');

    await expect(editor.replace(span(0, 0, 0, 5), 'goodbye')).resolves.toBe(true);

    expect(capability._text()).toBe('goodbye world');
  });

  it('inserts at the cursor', async () => {
    const { editor, capability } = open('hello world', [span(0, 5, 0, 5)]);

    await editor.insertAtCursor(',');

    expect(capability._text()).toBe('hello, world');
  });

  it('applies a batch against the document as it was, not one edit at a time', async () => {
    // Both ranges are stated against the original text. An implementation that
    // applied them front to back would shift the second one.
    const { editor, capability } = open('aaa bbb ccc');

    await editor.edit([
      { range: span(0, 0, 0, 3), text: 'xxxxxx' },
      { range: span(0, 8, 0, 11), text: 'y' },
    ]);

    expect(capability._text()).toBe('xxxxxx bbb y');
  });

  it('reports a refused edit rather than pretending it landed', async () => {
    const { editor, capability } = open('hello');
    capability._refuseNextEdit();

    await expect(editor.replace(span(0, 0, 0, 5), 'bye')).resolves.toBe(false);

    expect(capability._text()).toBe('hello');
  });

  it('transforms the primary selection', async () => {
    const { editor, capability } = open('hello world', [span(0, 0, 0, 5)]);

    await expect(editor.transformSelection((text) => text.toUpperCase())).resolves.toBe(true);

    expect(capability._text()).toBe('HELLO world');
  });

  it('refuses to transform when nothing is selected', async () => {
    const { editor, capability } = open('hello', [span(0, 2, 0, 2)]);

    await expect(editor.transformSelection((text) => text.toUpperCase())).resolves.toBe(false);

    expect(capability._text()).toBe('hello');
  });

  it('transforms every selection, passing its index', async () => {
    const { editor, capability } = open('aaa bbb ccc', [span(0, 0, 0, 3), span(0, 8, 0, 11)]);

    await expect(
      editor.transformSelections((text, index) => `${text}${String(index)}`)
    ).resolves.toBe(true);

    expect(capability._text()).toBe('aaa0 bbb ccc1');
  });

  it('refuses to transform selections when they are all carets', async () => {
    const { editor } = open('hello', [span(0, 1, 0, 1), span(0, 3, 0, 3)]);

    await expect(editor.transformSelections((text) => text)).resolves.toBe(false);
  });
});

describe('selection', () => {
  it('moves the cursor and reveals it', () => {
    const { editor, capability } = open('one\ntwo\nthree');

    editor.moveCursor(at(2, 1));

    expect(editor.selections).toEqual([span(2, 1, 2, 1)]);
    expect(capability.revealed).toEqual([span(2, 1, 2, 1)]);
  });

  it('selects a whole line, and ignores one that does not exist', () => {
    const { editor } = open('one\ntwo\nthree');

    editor.selectLine(1);
    expect(editor.selectedText()).toBe('two');

    editor.selectLine(99);
    expect(editor.selectedText()).toBe('two');
  });

  it('selects the word under the cursor', () => {
    const { editor } = open('const value = 1;', [span(0, 8, 0, 8)]);

    expect(editor.selectWord()).toBe(true);
    expect(editor.selectedText()).toBe('value');
  });

  it('honours a custom word pattern', () => {
    const { editor } = open('use kebab-case-name here', [span(0, 8, 0, 8)]);

    expect(editor.selectWord(/[\w-]+/)).toBe(true);
    expect(editor.selectedText()).toBe('kebab-case-name');
  });

  it('reports no word when the cursor is not on one', () => {
    const { editor } = open('   ', [span(0, 1, 0, 1)]);

    expect(editor.selectWord()).toBe(false);
  });
});

describe('offset arithmetic', () => {
  it('builds a range from two offsets across a line break', () => {
    const { editor } = open('one\ntwo\nthree');

    // 'two' starts at offset 4 and ends at 7.
    expect(editor.rangeOfOffsets(4, 7)).toEqual(span(1, 0, 1, 3));
  });

  it('resolves many offsets in one pass', () => {
    const { editor } = open('one\ntwo\nthree');

    expect(editor.positionsAt([0, 4, 8])).toEqual([at(0, 0), at(1, 0), at(2, 0)]);
  });

  it('clamps an out-of-range offset to the document', () => {
    const { editor } = open('abc');

    expect(editor.positionsAt([-5, 999])).toEqual([at(0, 0), at(0, 3)]);
  });

  it('puts an offset between CR and LF at the end of the line, as VS Code does', () => {
    // Where `$` with the `m` flag matches a second time in each line of a CRLF
    // document. No line is long enough for a position past its last character.
    const { editor } = open('ab\r\ncd\r\n');
    const ends = [...editor.text().matchAll(/$/gm)].map((match) => match.index);

    expect(ends).toEqual([2, 3, 6, 7, 8]);
    expect(editor.positionsAt(ends)).toEqual([at(0, 2), at(0, 2), at(1, 2), at(1, 2), at(2, 0)]);
    expect(editor.rangeOfOffsets(1, 3)).toEqual(span(0, 1, 0, 2));
  });

  it('resolves positions back to offsets', () => {
    const { editor } = open('one\ntwo\nthree');

    expect(editor.offsetsAt([at(0, 0), at(1, 0), at(2, 2)])).toEqual([0, 4, 10]);
  });

  it('returns empty without touching the document for an empty batch', () => {
    const { editor } = open('anything');

    expect(editor.positionsAt([])).toEqual([]);
    expect(editor.offsetsAt([])).toEqual([]);
  });

  it('stops a large batch when the operation is aborted', () => {
    const { editor } = open('one\ntwo\nthree');
    const controller = new AbortController();
    controller.abort();

    expect(() => editor.positionsAt([0, 1, 2], controller.signal)).toThrow();
    expect(() => editor.offsetsAt([at(0, 0)], controller.signal)).toThrow();
  });

  it('rebuilds its line table per call, so an edit cannot make offsets stale', async () => {
    // A cached table would still describe the pre-edit document here, and wrong
    // offsets corrupt a file rather than merely returning a wrong answer.
    const { editor } = open('one\ntwo');
    expect(editor.positionsAt([4])).toEqual([at(1, 0)]);

    await editor.edit([{ range: span(0, 0, 0, 0), text: 'XXXX' }]);

    expect(editor.positionsAt([4])).toEqual([at(0, 4)]);
  });
});

describe('cross-file edits', () => {
  it('passes the entries and metadata through', async () => {
    const capability = createFakeEditor();
    const editors = createEditorService(capability);
    const uri = { scheme: 'file', path: '/a.ts', fsPath: '/a.ts', toString: () => 'file:///a.ts' };

    await expect(
      editors.editFiles([{ uri, range: span(0, 0, 0, 1), text: 'x' }], {
        label: 'Rename',
        needsConfirmation: true,
      })
    ).resolves.toBe(true);

    expect(capability.workspaceEdits).toHaveLength(1);
    expect(capability.workspaceEdits[0]?.options).toEqual({
      label: 'Rename',
      needsConfirmation: true,
    });
  });

  it('does not need an open editor', async () => {
    const capability = createFakeEditor();

    await expect(createEditorService(capability).editFiles([])).resolves.toBe(true);
  });
});

describe('editStages', () => {
  it('lets each stage see what the previous one left behind', async () => {
    const { editor, capability } = open('b\na\nc', [span(0, 0, 2, 1)]);

    // Sort, then dedupe what sorting produced. One batch cannot express this:
    // both stages would be resolved against 'b\na\nc'.
    await editor.editStages([
      (current) =>
        current.selections.map((range) => ({
          range,
          text: current.text(range).split('\n').sort().join('\n'),
        })),
      (current) =>
        current.selections.map((range) => ({
          range,
          text: [...new Set(current.text(range).split('\n'))].join('\n'),
        })),
    ]);

    expect(capability._text()).toBe('a\nb\nc');
  });

  it('joins the stages into one undo step', async () => {
    const { editor, capability } = open('aaa bbb ccc');

    await editor.editStages([
      () => [{ range: span(0, 0, 0, 3), text: 'x' }],
      () => [{ range: span(0, 2, 0, 5), text: 'y' }],
      () => [{ range: span(0, 4, 0, 6), text: 'z' }],
    ]);

    // Open, add, close: the user-facing contract is one undo for the whole
    // transformation pipeline, not one undo per internal stage.
    expect(capability.undoStops).toEqual(['before', 'none', 'after']);
  });

  it('is its own step when there is only one stage', async () => {
    const { editor, capability } = open('aaa');

    await editor.editStages([() => [{ range: span(0, 0, 0, 3), text: 'x' }]]);

    expect(capability.undoStops).toEqual(['both']);
  });

  it('stops at the first refusal rather than applying later stages', async () => {
    const { editor, capability } = open('aaa bbb');
    capability._refuseNextEdit();
    const ran: number[] = [];

    await expect(
      editor.editStages([
        () => {
          ran.push(1);
          return [{ range: span(0, 0, 0, 3), text: 'x' }];
        },
        () => {
          ran.push(2);
          return [{ range: span(0, 4, 0, 7), text: 'y' }];
        },
      ])
    ).resolves.toBe(false);

    // Stage 2 would have been computed against a document stage 1 never changed.
    expect(ran).toEqual([1]);
    expect(capability._text()).toBe('aaa bbb');
  });

  it('closes accepted edits after a later stage rejects', async () => {
    const { editor, capability } = open('a');
    const failure = new Error('invalid transform input');
    await expect(
      editor.editStages([
        () => [{ range: span(0, 0, 0, 1), text: 'b' }],
        () => Promise.reject(failure),
      ])
    ).rejects.toBe(failure);
    expect(capability.undoStops).toEqual(['before', 'after']);
  });

  it('closes accepted edits when the final edit is refused', async () => {
    const { editor, capability } = open('a');
    await expect(
      editor.editStages([
        () => [{ range: span(0, 0, 0, 1), text: 'b' }],
        () => {
          capability._refuseNextEdit();
          return [{ range: span(0, 0, 0, 1), text: 'c' }];
        },
      ])
    ).resolves.toBe(false);
    expect(capability.undoStops).toEqual(['before', 'after']);
  });

  it('skips a stage with nothing to do without breaking the grouping', async () => {
    const { editor, capability } = open('aaa bbb');

    await editor.editStages([
      () => [{ range: span(0, 0, 0, 3), text: 'x' }],
      () => [],
      () => [{ range: span(0, 2, 0, 5), text: 'z' }],
    ]);

    expect(capability.undoStops).toEqual(['before', 'after']);
  });

  /**
   * A boundary belongs to the first and last stage that *edits*, not to the
   * first and last in the list — a stage is free to decide it has nothing to
   * do. Losing either one merges this call's work with whatever the user did
   * next to it, so a single undo takes back more than the command ever changed.
   */
  describe('when the stage at an end has nothing to do', () => {
    it('still opens the step, from the first stage that edits', async () => {
      const { editor, capability } = open('aaa bbb');

      await editor.editStages([
        () => [],
        () => [{ range: span(0, 0, 0, 3), text: 'x' }],
        () => [{ range: span(0, 2, 0, 5), text: 'z' }],
      ]);

      expect(capability.undoStops).toEqual(['before', 'after']);
    });

    it('still closes the step, after the last stage that edits', async () => {
      const { editor, capability } = open('aaa bbb');

      await editor.editStages([
        () => [{ range: span(0, 0, 0, 3), text: 'x' }],
        () => [{ range: span(0, 2, 0, 5), text: 'z' }],
        () => [],
      ]);

      expect(capability.undoStops).toEqual(['before', 'none', 'after']);
    });

    it('closes the step even when the only stage that edits is in the middle', async () => {
      const { editor, capability } = open('aaa bbb');

      await editor.editStages([() => [], () => [{ range: span(0, 0, 0, 3), text: 'x' }], () => []]);

      expect(capability.undoStops).toEqual(['before', 'after']);
    });

    it('opens nothing at all when no stage edits', async () => {
      const { editor, capability } = open('aaa bbb');

      await expect(editor.editStages([() => [], () => []])).resolves.toBe(true);

      expect(capability.undoStops).toEqual([]);
      expect(capability._text()).toBe('aaa bbb');
    });
  });

  it('accepts an async stage', async () => {
    const { editor, capability } = open('aaa', [span(0, 0, 0, 3)]);

    await editor.editStages([
      (current) => Promise.resolve(current.selections.map((range) => ({ range, text: 'x' }))),
    ]);

    expect(capability._text()).toBe('x');
  });

  it('does nothing for an empty stage list', async () => {
    const { editor, capability } = open('aaa');

    await expect(editor.editStages([])).resolves.toBe(true);

    expect(capability.undoStops).toEqual([]);
  });
});

describe('documents', () => {
  const SAMPLE = fakeUri('/workspace/sample.ts');
  const NOTES = fakeUri('/workspace/notes.md');

  /** A service over a fake with the sample shown and the notes loaded behind it. */
  const setup = (): { editors: EditorService; capability: FakeEditor } => {
    const capability = createFakeEditor();
    capability._open({ text: 'one\ntwo' });
    capability._open({
      uri: NOTES.toString(),
      text: '# Notes\nbody',
      languageId: 'markdown',
      show: false,
    });
    return { editors: createEditorService(capability), capability };
  };

  /** The loaded notes, or a failure that says so rather than an optional chain. */
  const notesOf = (editors: EditorService): OpenDocument => {
    const notes = editors.document(NOTES);
    if (notes === undefined) {
      throw new Error('expected the notes to be loaded');
    }
    return notes;
  };

  it('lists the loaded documents, shown or not', () => {
    const { editors } = setup();

    expect(
      editors.documents().map((document) => [document.uri.toString(), document.languageId])
    ).toEqual([
      ['file:///workspace/sample.ts', 'typescript'],
      ['file:///workspace/notes.md', 'markdown'],
    ]);
  });

  it('finds a loaded document by its URI, and nothing where none is loaded', () => {
    const { editors } = setup();

    expect(editors.document(NOTES)?.text()).toBe('# Notes\nbody');
    expect(editors.document(fakeUri('/workspace/missing.ts'))).toBeUndefined();
  });

  it('gives the same document by every route, so documents compare with ===', async () => {
    const { editors } = setup();

    const document = editors.document(SAMPLE);

    expect(document).toBeDefined();
    expect(editors.documents()[0]).toBe(document);
    expect(editors.active?.document).toBe(document);
    await expect(editors.openDocument(SAMPLE)).resolves.toBe(document);
    expect((await editors.show(SAMPLE)).document).toBe(document);
  });

  it('gives a new editor on every read, and the same document on each', () => {
    // Which is why "is this still the document I started on?" is asked of
    // `editor.document`, never of the editors themselves.
    const { editors } = setup();

    const first = editors.active;
    const second = editors.active;

    expect(first).not.toBe(second);
    expect(first?.document).toBe(second?.document);
  });

  it('gives a text editor command the document the service gives', () => {
    // A text editor command builds its editor through `toActiveEditor` on a
    // path of its own, with no service in between.
    const { editors, capability } = setup();
    const port = capability.active;
    if (port === undefined) {
      throw new Error('expected an active editor');
    }

    expect(toActiveEditor(port).document).toBe(editors.active?.document);
  });

  it('reads the document as it is now through a reference taken earlier', async () => {
    const { editors } = setup();
    const document = editors.document(SAMPLE);

    await editors.active?.replace(span(0, 0, 0, 3), 'ONE');

    expect(document?.text()).toBe('ONE\ntwo');
    expect(document?.version).toBe(2);
    expect(document?.isDirty).toBe(true);
  });

  it('reads a span, a line by number, and empty for a line that does not exist', () => {
    const { editors } = setup();
    const notes = notesOf(editors);

    expect(notes.lineCount).toBe(2);
    expect(notes.text(span(0, 2, 0, 7))).toBe('Notes');
    expect(notes.line(1)).toBe('body');
    expect(notes.line(9)).toBe('');
    expect(notes.line(-1)).toBe('');
  });

  it('does offset arithmetic on a document that has no editor', () => {
    const { editors } = setup();
    const notes = notesOf(editors);

    // '# Notes' is offsets 0 to 7, the break is at 7, and 'body' is 8 to 12.
    expect(notes.rangeOfOffsets(2, 10)).toEqual(span(0, 2, 1, 2));
    expect(notes.textOfOffsets(2, 10)).toBe('Notes\nbo');
    expect(notes.positionsAt([0, 8, 999])).toEqual([at(0, 0), at(1, 0), at(1, 4)]);
    expect(notes.offsetsAt([at(0, 2), at(1, 4)])).toEqual([2, 12]);
    expect(notes.positionsAt([])).toEqual([]);
    expect(notes.offsetsAt([])).toEqual([]);
  });

  it('stops a batch of offsets when the operation is aborted', () => {
    const { editors } = setup();
    const notes = notesOf(editors);
    const controller = new AbortController();
    controller.abort();

    expect(() => notes.positionsAt([0, 1], controller.signal)).toThrow();
    expect(() => notes.offsetsAt([at(0, 0)], controller.signal)).toThrow();
  });

  it('loads a document without showing it', async () => {
    const { editors } = setup();

    const notes = await editors.openDocument(NOTES);

    expect(notes.line(0)).toBe('# Notes');
    expect(editors.active?.document).toBe(editors.document(SAMPLE));
  });

  it('rejects when the resource cannot be read', async () => {
    const { editors } = setup();

    await expect(editors.openDocument(fakeUri('/workspace/missing.ts'))).rejects.toThrow(
      'cannot open file:///workspace/missing.ts'
    );
  });

  it('creates an untitled document from text', async () => {
    const { editors } = setup();

    const draft = await editors.openDocument({ content: 'draft', languageId: 'markdown' });

    expect({
      isUntitled: draft.isUntitled,
      isDirty: draft.isDirty,
      languageId: draft.languageId,
      text: draft.text(),
    }).toEqual({ isUntitled: true, isDirty: true, languageId: 'markdown', text: 'draft' });
    expect(editors.documents()).toContain(draft);
    expect(editors.active?.document).toBe(editors.document(SAMPLE));
  });

  it('shows a document named by its URI, with the options it was given', async () => {
    const { editors, capability } = setup();

    const editor = await editors.show(NOTES, { selection: span(1, 0, 1, 4), preview: false });

    expect(editor.document).toBe(editors.document(NOTES));
    expect(editor.selectedText()).toBe('body');
    expect(editors.active?.document).toBe(editor.document);
    expect(capability.shown.map((request) => [request.uri.toString(), request.options])).toEqual([
      ['file:///workspace/notes.md', { selection: span(1, 0, 1, 4), preview: false }],
    ]);
  });

  it('shows an open document without loading it again', async () => {
    const { editors, capability } = setup();
    const notes = notesOf(editors);
    const loads = vi.spyOn(capability, 'openDocument');

    const editor = await editors.show(notes);

    expect(editor.document).toBe(notes);
    expect(loads).not.toHaveBeenCalled();
  });

  it('creates and shows a document from text', async () => {
    const { editors, capability } = setup();

    const editor = await editors.show(
      { content: '# Report', languageId: 'markdown' },
      { column: 'beside' }
    );

    expect(editor.text()).toBe('# Report');
    expect(editor.languageId).toBe('markdown');
    expect(editor.document.isUntitled).toBe(true);
    expect(editors.active?.document).toBe(editor.document);
    expect(capability.shown.map((request) => request.options)).toEqual([{ column: 'beside' }]);
  });

  it('shows what is at the URI of a document that has since been closed', async () => {
    // The reference outlived the document. Showing it has to mean "show what
    // is there now", not "fail because this object is stale".
    const { editors, capability } = setup();
    const stale = notesOf(editors);
    capability._close(NOTES.toString());
    capability._open({ uri: NOTES.toString(), text: '# Notes, again', show: false });

    const editor = await editors.show(stale);

    expect(stale.isClosed).toBe(true);
    expect(editor.document).not.toBe(stale);
    expect(editor.text()).toBe('# Notes, again');
  });

  it('rejects when a closed document has nothing left to show', async () => {
    const { editors, capability } = setup();
    const stale = notesOf(editors);
    capability._close(NOTES.toString());

    await expect(editors.show(stale)).rejects.toThrow('cannot open file:///workspace/notes.md');
  });

  it('shows a document it did not hand out, by its URI', async () => {
    // A document from a second copy of this package, or a test's own
    // stand-in: nothing here knows the object, and its URI still says which
    // document is meant.
    const { editors } = setup();
    const notes = notesOf(editors);
    const foreign: OpenDocument = { ...notes };

    const editor = await editors.show(foreign);

    expect(editor.document).toBe(notes);
  });

  it('creates new text once, then shows the document that made', async () => {
    const { editors, capability } = setup();
    const creates = vi.spyOn(capability, 'openDocument');

    const editor = await editors.show({ content: 'draft' });

    expect(creates).toHaveBeenCalledTimes(1);
    expect(capability.shown.map((request) => request.uri.toString())).toEqual([
      editor.document.uri.toString(),
    ]);
    expect(editors.documents().filter((document) => document.isUntitled)).toEqual([
      editor.document,
    ]);
  });
});

describe('events', () => {
  const SAMPLE = fakeUri('/workspace/sample.ts');
  const NOTES = fakeUri('/workspace/notes.md');

  /** A service over a fake with the sample shown and the notes loaded behind it. */
  const setup = (): {
    editors: ReturnType<typeof createEditorService>;
    capability: FakeEditor;
  } => {
    const capability = createFakeEditor();
    capability._open({ text: 'one\ntwo' });
    capability._open({
      uri: NOTES.toString(),
      text: '# Notes\nbody',
      languageId: 'markdown',
      show: false,
    });
    return { editors: createEditorService(capability), capability };
  };

  /** A macrotask later, by when a selection set through an editor is reported. */
  const afterwards = (): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

  it("hands an active-editor listener the service's editor, and undefined while there is none", () => {
    const { editors, capability } = setup();
    const seen: (ActiveEditor | undefined)[] = [];
    editors.onDidChangeActive((editor) => {
      seen.push(editor);
    });

    capability._focus(NOTES.toString());

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBeUndefined();
    // `currentLine` is the service's: what the port hands over has no such
    // helper, so reading it here says the editor was converted on the way.
    expect(seen[1]?.currentLine()).toBe('# Notes');
    expect(seen[1]?.document).toBe(editors.document(NOTES));
  });

  it('hands a selection listener the editor, the selections and what moved them', () => {
    const { editors, capability } = setup();
    const seen: SelectionChange[] = [];
    editors.onDidChangeSelection((change) => {
      seen.push(change);
    });

    capability._select([span(1, 0, 1, 3)], { kind: 'mouse' });

    expect(seen).toHaveLength(1);
    expect(seen[0]?.kind).toBe('mouse');
    expect(seen[0]?.selections).toEqual([span(1, 0, 1, 3)]);
    expect(seen[0]?.editor.selectedText()).toBe('two');
    expect(seen[0]?.editor.document).toBe(editors.document(SAMPLE));
  });

  it('reports a selection its own editor set, once that call has returned', async () => {
    const { editors } = setup();
    const seen: string[] = [];
    editors.onDidChangeSelection((change) => {
      seen.push(`${String(change.kind)} ${change.editor.selectedText()}`);
    });

    editors.active?.select(span(0, 0, 0, 3));
    const duringTheCall = [...seen];
    await afterwards();

    // A handler that selects and then goes on working is not re-entered by its
    // own listener half way through.
    expect(duringTheCall).toEqual([]);
    expect(seen).toEqual(['command one']);
  });

  it('hands every document listener the document the service gives', () => {
    const { editors, capability } = setup();
    const notes = editors.document(NOTES);
    const seen: [string, OpenDocument][] = [];
    editors.onDidOpenDocument((document) => seen.push(['open', document]));
    editors.onDidChangeDocument((change) =>
      seen.push([`change ${String(change.changes.length)}`, change.document])
    );
    editors.onDidSaveDocument((document) => seen.push(['save', document]));
    editors.onDidCloseDocument((document) => seen.push(['close', document]));

    capability._edit([{ range: span(0, 0, 0, 0), text: '!' }], { uri: NOTES.toString() });
    capability._save(NOTES.toString());
    capability._setLanguage('plaintext', NOTES.toString());
    capability._close(NOTES.toString());

    expect(seen.map(([what]) => what)).toEqual([
      'change 1',
      // Turning unsaved, then turning saved, each with no text in it. Code
      // that counts edits has to look at `changes`, not at the calls.
      'change 0',
      'change 0',
      'change 0',
      'save',
      'close',
      'open',
      'close',
    ]);
    expect(notes).toBeDefined();
    expect(seen.map(([, document]) => document === notes)).toEqual(
      Array.from({ length: 8 }, () => true)
    );
  });

  it('passes on the spans and the reason of a change as they came', () => {
    const { editors, capability } = setup();
    const seen: DocumentChange[] = [];
    editors.onDidChangeDocument((change) => {
      seen.push(change);
    });

    capability._edit(
      [
        { range: span(0, 0, 0, 3), text: 'ONE' },
        { range: span(1, 0, 1, 3), text: '' },
      ],
      { reason: 'undo' }
    );

    expect(seen[0]?.reason).toBe('undo');
    // Last in the document first, each where it was before the batch: 'two'
    // began at offset 4 of 'one\ntwo' whatever the first span grew to.
    expect(seen[0]?.changes).toEqual([
      { range: span(1, 0, 1, 3), rangeOffset: 4, rangeLength: 3, text: '' },
      { range: span(0, 0, 0, 3), rangeOffset: 0, rangeLength: 3, text: 'ONE' },
    ]);
  });

  it('tells its own listeners about a document it created, by the time the caller has it', async () => {
    const { editors } = setup();
    const opened: OpenDocument[] = [];
    editors.onDidOpenDocument((document) => {
      opened.push(document);
    });

    const draft = await editors.openDocument({ content: 'draft' });

    expect(opened).toEqual([draft]);
    expect(opened[0]).toBe(draft);
  });

  it('stops a listener when its subscription is disposed, and leaves the rest', () => {
    const { editors, capability } = setup();
    const first = vi.fn();
    const second = vi.fn();
    const subscription = editors.onDidSaveDocument(first);
    editors.onDidSaveDocument(second);
    capability._edit([{ range: span(0, 0, 0, 0), text: '!' }]);

    subscription.dispose();
    capability._save();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('ends every subscription still open when it is disposed', async () => {
    const { editors, capability } = setup();
    const listener = vi.fn();
    editors.onDidChangeActive(listener);
    editors.onDidChangeSelection(listener);
    editors.onDidOpenDocument(listener);
    editors.onDidChangeDocument(listener);
    editors.onDidSaveDocument(listener);
    editors.onDidCloseDocument(listener);

    editors.dispose();
    // Something of every kind: an edit and a save, a selection, a change of
    // language, a move of the focus, a document opened and one closed.
    capability._edit([{ range: span(0, 0, 0, 0), text: '!' }]);
    capability._save();
    capability._select([span(0, 0, 0, 1)]);
    capability._setLanguage('plaintext');
    capability._focus(NOTES.toString());
    capability._open({ uri: 'file:/workspace/other.md', text: '', show: false });
    capability._close(NOTES.toString());
    await afterwards();

    expect(listener).not.toHaveBeenCalled();
  });

  it('asks the port for a subscription once and releases it once, whoever gets there first', () => {
    const capability = createFakeEditor();
    const release = vi.fn();
    const subscribe = vi.spyOn(capability, 'onDidOpenDocument').mockReturnValue({
      dispose: release,
    });
    const editors = createEditorService(capability);

    const subscription = editors.onDidOpenDocument(() => undefined);
    subscription.dispose();
    subscription.dispose();
    editors.dispose();

    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('subscribes to nothing once it has been disposed', () => {
    const capability = createFakeEditor();
    const subscribe = vi.spyOn(capability, 'onDidOpenDocument');
    const editors = createEditorService(capability);
    editors.dispose();
    const listener = vi.fn();

    // Nothing would release a subscription made now, so none is made.
    const subscription = editors.onDidOpenDocument(listener);
    capability._open({ text: 'late' });

    expect(subscribe).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    expect(() => {
      subscription.dispose();
    }).not.toThrow();
  });
});
