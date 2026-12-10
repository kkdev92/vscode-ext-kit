/**
 * Pure unit suite for `FakeEditor`'s scripting controls: what `_open`,
 * `_close`, `_focus`, `_edit`, `_select`, `_save` and `_setLanguage` make the
 * port report afterwards, and which events each one fires. These are the
 * fake's own rules, the ones a test author leans on when setting a scene. Where
 * the fake has to behave as VS Code does is pinned by the shared port contract
 * and by `fake-fidelity.test.ts`, not here.
 */
import { describe, expect, it } from 'vitest';

import { createFakeEditor } from '../../../src/testing/fakes/fake-editor.js';
import type { FakeEditor } from '../../../src/testing/fakes/fake-editor.js';
import type { OpenTextDocument, TextRange } from '../../../src/foundation/platform/ports.js';

const SAMPLE = 'file:///workspace/sample.ts';
const NOTES = 'file:///workspace/notes.md';

const span = (start: number, end: number): TextRange => ({
  start: { line: 0, character: start },
  end: { line: 0, character: end },
});

/** The loaded document at a URI, or a failure that says which one was missing. */
function documentAt(editors: FakeEditor, uri: string): OpenTextDocument {
  const found = editors.documents().find((document) => document.uri.toString() === uri);
  if (found === undefined) {
    throw new Error(`expected a loaded document at ${uri}`);
  }
  return found;
}

/** A fake with the sample focused and the notes loaded behind it. */
function scene(): FakeEditor {
  const editors = createFakeEditor();
  editors._open({ text: 'sample' });
  editors._open({ uri: NOTES, text: '# Notes', languageId: 'markdown', show: false });
  return editors;
}

describe('opening', () => {
  it('keeps every document opened, and focuses the last one shown', () => {
    const editors = createFakeEditor();

    editors._open({ uri: 'file:/workspace/a.ts', text: 'a' });
    editors._open({ uri: 'file:/workspace/b.ts', text: 'b' });

    expect(editors.documents().map((document) => document.uri.toString())).toEqual([
      'file:///workspace/a.ts',
      'file:///workspace/b.ts',
    ]);
    expect(editors.active?.getText()).toBe('b');
  });

  it('loads a document without moving the focus when told not to show it', () => {
    const editors = scene();

    expect(editors.documents()).toHaveLength(2);
    expect(editors.active?.uri.toString()).toBe(SAMPLE);
  });

  it('replaces a document opened again at its URI, and the old reference reads closed', () => {
    const editors = createFakeEditor();
    editors._open({ text: 'first' });
    const first = documentAt(editors, SAMPLE);

    editors._open({ text: 'second' });

    expect(editors.documents()).toHaveLength(1);
    expect(documentAt(editors, SAMPLE)).not.toBe(first);
    expect(first.isClosed).toBe(true);
    expect(first.getText()).toBe('first');
  });

  it('takes a URI in either form it is written', () => {
    const editors = scene();

    expect(editors._text('file:/workspace/notes.md')).toBe('# Notes');
    expect(editors._text('file:///workspace/notes.md')).toBe('# Notes');
  });

  it('starts a file saved and an untitled document with text unsaved', () => {
    const editors = createFakeEditor();

    editors._open({ uri: 'file:/workspace/a.ts', text: 'a' });
    editors._open({ uri: 'untitled:Untitled-1', text: 'draft' });
    editors._open({ uri: 'untitled:Untitled-2', text: '' });

    expect(editors.documents().map((document) => document.isDirty)).toEqual([false, true, false]);
  });

  it('starts a document unsaved, or saved, when the test says so', () => {
    const editors = createFakeEditor();

    editors._open({ uri: 'file:/workspace/a.ts', text: 'a', dirty: true });
    editors._open({ uri: 'untitled:Untitled-1', text: 'draft', dirty: false });

    expect(editors.documents().map((document) => document.isDirty)).toEqual([true, false]);
  });
});

describe('closing and focusing', () => {
  it('leaves no editor active once the active document is closed, whatever else is open', () => {
    const editors = scene();

    editors._close();

    expect(editors.active).toBeUndefined();
    expect(editors.documents().map((document) => document.uri.toString())).toEqual([NOTES]);
  });

  it('leaves the active editor alone when another document is closed', () => {
    const editors = scene();
    const notes = documentAt(editors, NOTES);

    editors._close(NOTES);

    expect(notes.isClosed).toBe(true);
    expect(editors.active?.uri.toString()).toBe(SAMPLE);
  });

  it('moves the focus between open documents, and to no editor at all', () => {
    const editors = scene();

    editors._focus(NOTES);
    expect(editors.active?.document).toBe(documentAt(editors, NOTES));

    editors._focus(undefined);
    expect(editors.active).toBeUndefined();
    expect(editors.documents()).toHaveLength(2);
  });
});

describe('changing a document', () => {
  it('edits as typing does: the text changes, the version moves by one, the document is unsaved', () => {
    const editors = scene();
    const sample = documentAt(editors, SAMPLE);

    editors._edit([
      { range: span(0, 0), text: '<' },
      { range: span(6, 6), text: '>' },
    ]);

    expect(editors._text()).toBe('<sample>');
    expect(sample.version).toBe(2);
    expect(sample.isDirty).toBe(true);
  });

  it('edits the document it is pointed at, not the active one', () => {
    const editors = scene();

    editors._edit([{ range: span(0, 1), text: '##' }], { uri: NOTES });

    expect(editors._text(NOTES)).toBe('## Notes');
    expect(editors._text()).toBe('sample');
    expect(documentAt(editors, NOTES).version).toBe(2);
    expect(documentAt(editors, SAMPLE).version).toBe(1);
  });

  it('ignores a batch that changes nothing', () => {
    const editors = scene();
    const sample = documentAt(editors, SAMPLE);

    editors._edit([]);
    editors._edit([{ range: span(2, 2), text: '' }]);

    expect(sample.version).toBe(1);
    expect(sample.isDirty).toBe(false);
  });

  it('refuses a batch whose ranges overlap, as the port does', () => {
    const editors = scene();

    expect(() => {
      editors._edit([
        { range: span(0, 3), text: 'X' },
        { range: span(1, 1), text: 'Y' },
      ]);
    }).toThrow('Overlapping ranges are not allowed!');
    expect(editors._text()).toBe('sample');
  });

  it('marks a document saved without touching its version', () => {
    const editors = scene();
    const sample = documentAt(editors, SAMPLE);
    editors._edit([{ range: span(0, 0), text: '!' }]);

    editors._save();

    expect(sample.isDirty).toBe(false);
    expect(sample.version).toBe(2);
  });

  it('changes the language on the same object, at the same version', () => {
    const editors = scene();
    const notes = documentAt(editors, NOTES);

    editors._setLanguage('plaintext', NOTES);

    expect(notes.languageId).toBe('plaintext');
    expect(documentAt(editors, NOTES)).toBe(notes);
    expect(notes.version).toBe(1);
  });
});

describe('a control aimed at nothing', () => {
  it('throws when it names a URI nothing is open at, saying which', () => {
    const editors = scene();
    const missing = 'file:/workspace/typo.ts';
    const message = 'The fake editor has no document at file:///workspace/typo.ts.';

    expect(() => {
      editors._close(missing);
    }).toThrow(message);
    expect(() => {
      editors._focus(missing);
    }).toThrow(message);
    expect(() => {
      editors._edit([{ range: span(0, 0), text: 'x' }], { uri: missing });
    }).toThrow(message);
    expect(() => {
      editors._save(missing);
    }).toThrow(message);
    expect(() => {
      editors._setLanguage('markdown', missing);
    }).toThrow(message);
    expect(() => editors._text(missing)).toThrow(message);
  });

  it('does nothing when it means the active editor and there is none', () => {
    const editors = createFakeEditor();

    editors._close();
    editors._edit([{ range: span(0, 0), text: 'x' }]);
    editors._save();
    editors._setLanguage('markdown');

    expect(editors._text()).toBe('');
    expect(editors.documents()).toEqual([]);
  });
});

describe('events', () => {
  /** Subscribes to all six events and writes each down as a short line. */
  function record(editors: FakeEditor): string[] {
    const seen: string[] = [];
    const active = (): string => editors.active?.uri.toString() ?? 'none';
    editors.onDidChangeActive((editor) => {
      seen.push(`active ${editor?.uri.toString() ?? 'none'}`);
    });
    editors.onDidChangeSelection((change) => {
      const spans = change.selections.map(
        (range) => `${String(range.start.character)}-${String(range.end.character)}`
      );
      seen.push(`selection ${change.editor.uri.toString()} ${String(change.kind)} ${spans.join()}`);
    });
    editors.onDidOpenDocument((document) => {
      seen.push(`open ${document.uri.toString()} (active ${active()})`);
    });
    editors.onDidChangeDocument((change) => {
      seen.push(
        `change ${change.document.uri.toString()} ${String(change.changes.length)} ${String(change.reason)}`
      );
    });
    editors.onDidSaveDocument((document) => {
      seen.push(`save ${document.uri.toString()}`);
    });
    editors.onDidCloseDocument((document) => {
      seen.push(`close ${document.uri.toString()} (active ${active()})`);
    });
    return seen;
  }

  it('opens a document the way a user does: the document first, then its editor by way of none', () => {
    const editors = scene();
    const seen = record(editors);

    editors._open({ uri: 'file:/workspace/b.ts', text: 'b' });

    expect(seen).toEqual([
      // The editor that had the focus still has it while the document opens.
      `open file:///workspace/b.ts (active ${SAMPLE})`,
      'active none',
      'active file:///workspace/b.ts',
    ]);
  });

  it('opens a document that is not shown and reports nothing about editors', () => {
    const editors = scene();
    const seen = record(editors);

    editors._open({ uri: 'file:/workspace/b.ts', text: 'b', show: false });

    expect(seen).toEqual([`open file:///workspace/b.ts (active ${SAMPLE})`]);
  });

  it('replaces a document by closing the one that was there first', () => {
    const editors = createFakeEditor();
    editors._open({ text: 'first' });
    const seen = record(editors);

    editors._open({ text: 'second' });

    expect(seen).toEqual([
      `close ${SAMPLE} (active none)`,
      'active none',
      `open ${SAMPLE} (active none)`,
      `active ${SAMPLE}`,
    ]);
  });

  it('moves the focus by way of no editor, and says nothing when it does not move', () => {
    const editors = scene();
    const seen = record(editors);

    editors._focus(SAMPLE);
    editors._focus(NOTES);
    editors._focus(undefined);
    editors._focus(undefined);

    expect(seen).toEqual(['active none', `active ${NOTES}`, 'active none']);
  });

  it('selects as the keyboard does unless told what moved the selections', () => {
    const editors = scene();
    const seen = record(editors);

    editors._select([span(0, 3)]);
    editors._select([span(1, 2)], { kind: 'mouse' });
    // Passed, so kept: this is the selection change VS Code reports with no
    // cause, as it does for a cursor an edit carried along.
    editors._select([span(2, 2)], { kind: undefined });
    // The selections the editor has already. Nothing moved, nothing is said.
    editors._select([span(2, 2)]);
    editors._select([]);

    expect(seen).toEqual([
      `selection ${SAMPLE} keyboard 0-3`,
      `selection ${SAMPLE} mouse 1-2`,
      `selection ${SAMPLE} undefined 2-2`,
    ]);
    expect(editors.active?.selections).toEqual([span(2, 2)]);
  });

  it('selects in the document it is pointed at, whose editor need not have the focus', () => {
    const editors = scene();
    const seen = record(editors);

    editors._select([span(2, 7)], { uri: NOTES });

    expect(seen).toEqual([`selection ${NOTES} keyboard 2-7`]);
    expect(editors.active?.uri.toString()).toBe(SAMPLE);
  });

  it('marks an edit as an undo or a redo when told to', () => {
    const editors = scene();
    editors._edit([{ range: span(0, 0), text: '!' }]);
    const seen = record(editors);

    editors._edit([{ range: span(0, 1), text: '' }], { reason: 'undo' });
    editors._edit([{ range: span(0, 0), text: '!' }], { reason: 'redo' });
    editors._edit([{ range: span(0, 0), text: '?' }]);

    expect(seen).toEqual([
      `change ${SAMPLE} 1 undo`,
      `change ${SAMPLE} 1 redo`,
      `change ${SAMPLE} 1 undefined`,
    ]);
  });

  it('has fired every event of a control by the time the control returns', () => {
    const editors = scene();
    const seen = record(editors);

    editors._edit([{ range: span(0, 0), text: '!' }]);
    const afterTheEdit = seen.length;
    editors._save();
    const afterTheSave = seen.length;
    editors._setLanguage('plaintext');
    const afterTheLanguage = seen.length;
    editors._close();

    // A test can assert straight after a control, with nothing to wait for.
    expect([afterTheEdit, afterTheSave, afterTheLanguage, seen.length]).toEqual([2, 5, 7, 9]);
  });

  it('lets a listener that throws fail the control that fired the event', () => {
    // VS Code catches such a listener and writes to its log. A test is better
    // served by the failure arriving where it can be seen.
    const editors = scene();
    editors.onDidChangeDocument(() => {
      throw new Error('listener failed');
    });

    expect(() => {
      editors._edit([{ range: span(0, 0), text: '!' }]);
    }).toThrow('listener failed');
  });

  it('says nothing about a cross-file edit, which it only records', async () => {
    const editors = scene();
    const seen = record(editors);

    await editors.applyWorkspaceEdit([
      { uri: documentAt(editors, NOTES).uri, range: span(0, 0), text: '!' },
    ]);

    expect(seen).toEqual([]);
    expect(editors.workspaceEdits).toHaveLength(1);
  });
});

describe('showing through the port', () => {
  it('records each request with its options, in order', async () => {
    const editors = scene();

    await editors.showDocument(documentAt(editors, NOTES).uri, { preview: false });
    await editors.showDocument(documentAt(editors, SAMPLE).uri);

    expect(editors.shown.map((request) => [request.uri.toString(), request.options])).toEqual([
      [NOTES, { preview: false }],
      [SAMPLE, {}],
    ]);
  });

  it('numbers the untitled documents it creates', async () => {
    const editors = createFakeEditor();

    const first = await editors.openDocument({ content: 'a' });
    const second = await editors.openDocument({});

    expect([first.uri.toString(), second.uri.toString()]).toEqual([
      'untitled:Untitled-1',
      'untitled:Untitled-2',
    ]);
  });
});
