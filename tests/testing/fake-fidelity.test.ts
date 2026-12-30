/**
 * Where the port fakes have to behave as VS Code does for a test built on them
 * to mean anything: the cases below are ones where a fake that is merely
 * convenient lets code pass that fails in a real window.
 *
 * Each case names the platform behaviour it follows. What the fakes leave out
 * on purpose is stated in their own module comments and is not asserted here.
 */
import { describe, expect, it, vi } from 'vitest';

import { SettingsTarget } from '../../src/foundation/platform/ports.js';
import type { WebviewViewSurface } from '../../src/foundation/platform/ports.js';
import { createFakeCommands } from '../../src/testing/fakes/fake-commands.js';
import { createFakeEditor } from '../../src/testing/fakes/fake-editor.js';
import { fakeUri } from '../../src/testing/fakes/fake-filewatcher.js';
import { createFakeSettings } from '../../src/testing/fakes/fake-settings.js';
import { createFakeWebviews } from '../../src/testing/fakes/fake-webview.js';
import { createMockMemento } from '../../src/testing/mock/vscode-mock.js';

describe("the vscode mock's memento", () => {
  it('keeps an object as its JSON round trip, as VS Code does', async () => {
    const memento = createMockMemento(vi);
    const value = { names: ['a'], at: new Date(0) };

    await memento.update('key', value);
    value.names.push('b');

    expect(memento.get('key')).toEqual({ names: ['a'], at: '1970-01-01T00:00:00.000Z' });
  });
});

describe('the fake settings', () => {
  describe('a write', () => {
    it('replaces the value of a tier that has no resource, whatever resource it was written through', async () => {
      const settings = createFakeSettings();
      settings._set('sample', 'depth', 'globalValue', 1);

      await settings.update('sample', 'depth', 2, SettingsTarget.Global, {
        resource: fakeUri('/workspace/a.ts'),
      });

      expect(settings.inspect<number>('sample', 'depth')?.globalValue).toBe(2);
      expect(settings.read('sample', 'depth')).toBe(2);
    });

    it('removes that value whatever scope the removal is made through', async () => {
      const settings = createFakeSettings();
      await settings.update('sample', 'depth', 2, SettingsTarget.Global, {
        resource: fakeUri('/workspace/a.ts'),
        languageId: 'typescript',
      });

      await settings.update('sample', 'depth', undefined, SettingsTarget.Global);

      expect(settings.read('sample', 'depth')).toBeUndefined();
      expect(settings.inspect('sample', 'depth')?.globalValue).toBeUndefined();
    });

    it('keeps one value per tier when a language is named for a tier that has none', () => {
      const settings = createFakeSettings();
      settings._set('sample', 'depth', 'workspaceValue', 1, { languageId: 'typescript' });
      settings._set('sample', 'depth', 'workspaceValue', 2);

      expect(settings.inspect<number>('sample', 'depth')?.workspaceValue).toBe(2);
    });
  });

  describe('object values across tiers', () => {
    it('merge at every depth, as VS Code merges configuration', () => {
      const settings = createFakeSettings();
      settings._set('sample', 'rules', 'defaultValue', {
        lint: { level: 'warn', fix: true },
        tabs: 2,
      });
      settings._set('sample', 'rules', 'globalValue', { lint: { level: 'error' } });

      expect(settings.read('sample', 'rules')).toEqual({
        lint: { level: 'error', fix: true },
        tabs: 2,
      });
    });

    it('merge from the last tier that is not an object onwards', () => {
      const settings = createFakeSettings();
      settings._set('sample', 'rules', 'defaultValue', 'off');
      settings._set('sample', 'rules', 'globalValue', { tabs: 2 });
      settings._set('sample', 'rules', 'workspaceValue', { lint: true });

      expect(settings.read('sample', 'rules')).toEqual({ tabs: 2, lint: true });
    });

    it('are replaced whole by an array or a scalar in a later tier', () => {
      const settings = createFakeSettings();
      settings._set('sample', 'rules', 'defaultValue', { list: [1, 2], tabs: 2 });
      settings._set('sample', 'rules', 'globalValue', { list: [3] });
      settings._set('sample', 'other', 'defaultValue', { tabs: 2 });
      settings._set('sample', 'other', 'globalValue', 'off');

      expect(settings.read('sample', 'rules')).toEqual({ list: [3], tabs: 2 });
      expect(settings.read('sample', 'other')).toBe('off');
    });

    it('leave the stored tiers as they were written', () => {
      const settings = createFakeSettings();
      const defaults = { lint: { level: 'warn' } };
      settings._set('sample', 'rules', 'defaultValue', defaults);
      settings._set('sample', 'rules', 'globalValue', { lint: { fix: true } });

      settings.read('sample', 'rules');

      expect(defaults).toEqual({ lint: { level: 'warn' } });
      expect(settings.inspect('sample', 'rules')?.defaultValue).toEqual({
        lint: { level: 'warn' },
      });
    });
  });
});

describe('the fake webviews', () => {
  it('report a message posted to a closed panel as not delivered, and record none', async () => {
    const webviews = createFakeWebviews();
    const surface = webviews.createPanel({ viewType: 'sample.panel', title: 'Sample' });
    await surface.postMessage('while open');

    surface.dispose();

    await expect(surface.postMessage('after close')).resolves.toBe(false);
    expect(webviews.panels[0]?.posted).toEqual(['while open']);
  });

  it('refuse HTML for a closed panel, as the platform does', () => {
    const webviews = createFakeWebviews();
    const surface = webviews.createPanel({ viewType: 'sample.panel', title: 'Sample' });
    surface.setHtml('<p>open</p>');

    webviews.panels[0]?._close();

    expect(() => {
      surface.setHtml('<p>late</p>');
    }).toThrow('Webview is disposed');
    expect(webviews.panels[0]?.html).toBe('<p>open</p>');
  });

  it('deliver nothing from a closed panel', () => {
    const webviews = createFakeWebviews();
    const surface = webviews.createPanel({ viewType: 'sample.panel', title: 'Sample' });
    const received: unknown[] = [];
    surface.onDidReceiveMessage((message) => {
      received.push(message);
    });

    webviews.panels[0]?._receive('while open');
    webviews.panels[0]?._close();
    webviews.panels[0]?._receive('after close');

    expect(received).toEqual(['while open']);
  });

  it('report a message posted to a hidden view as not delivered, and deliver to the next one', async () => {
    const webviews = createFakeWebviews();
    const surfaces: WebviewViewSurface[] = [];
    webviews.registerViewProvider(
      'sample.view',
      (surface) => {
        surfaces.push(surface);
      },
      {}
    );
    const view = webviews.views[0];
    await view?._reveal();
    await surfaces[0]?.postMessage('first');

    view?._hide();

    await expect(surfaces[0]?.postMessage('to the hidden one')).resolves.toBe(false);
    expect(() => surfaces[0]?.setHtml('<p>late</p>')).toThrow('Webview is disposed');

    await view?._reveal();
    await expect(surfaces[1]?.postMessage('second')).resolves.toBe(true);
    expect(view?.posted).toEqual(['first', 'second']);
  });

  it('hand back the panel a restorer was given, not the last one opened', async () => {
    const webviews = createFakeWebviews();
    webviews.registerPanelSerializer('sample.panel', (surface) => {
      surface.setHtml('<p>restored</p>');
      // Restoring opens a second panel beside it.
      webviews.createPanel({ viewType: 'sample.other', title: 'Other' });
    });

    const restored = await webviews.serializers[0]?._restore({});

    expect(restored?.request.viewType).toBe('sample.panel');
    expect(restored?.html).toBe('<p>restored</p>');
  });
});

describe('the fake editor', () => {
  const uriOf = (raw: string): { scheme: string; path: string; text: string } => {
    const editors = createFakeEditor();
    editors._open({ text: '', uri: raw });
    const uri = editors.active?.uri;
    return { scheme: uri?.scheme ?? '', path: uri?.path ?? '', text: uri?.toString() ?? '' };
  };

  it('reads a URI written in full, and writes it back the same', () => {
    expect(uriOf('file:///work/notes.md')).toEqual({
      scheme: 'file',
      path: '/work/notes.md',
      text: 'file:///work/notes.md',
    });
  });

  it('still reads the short scheme:path form', () => {
    expect(uriOf('file:/work/notes.md')).toEqual({
      scheme: 'file',
      path: '/work/notes.md',
      text: 'file:///work/notes.md',
    });
  });

  it('writes a URI without an authority as VS Code does: slashes for file only', () => {
    expect(uriOf('untitled:Untitled-1')).toEqual({
      scheme: 'untitled',
      path: 'Untitled-1',
      text: 'untitled:Untitled-1',
    });
  });

  it('keeps an authority out of the path', () => {
    expect(uriOf('vscode-remote://ssh-box/home/dev/notes.md')).toEqual({
      scheme: 'vscode-remote',
      path: '/home/dev/notes.md',
      text: 'vscode-remote://ssh-box/home/dev/notes.md',
    });
  });

  const at = (character: number): { line: number; character: number } => ({ line: 0, character });

  it('spends neither a queued refusal nor an undo stop on a batch it rejects', async () => {
    // VS Code rejects an overlapping batch in the extension host, before the
    // window is asked to apply it. Whether the window would have refused is a
    // question that batch never reaches.
    const editors = createFakeEditor();
    editors._open({ text: 'abcdef' });
    editors._refuseNextEdit();

    await expect(
      editors.active?.applyEdits([
        { range: { start: at(0), end: at(3) }, text: 'X' },
        { range: { start: at(2), end: at(5) }, text: 'Y' },
      ])
    ).rejects.toThrow('Overlapping ranges are not allowed!');

    expect(editors._text()).toBe('abcdef');
    expect(editors.undoStops).toEqual([]);
    await expect(
      editors.active?.applyEdits([{ range: { start: at(0), end: at(1) }, text: 'X' }])
    ).resolves.toBe(false);
  });

  it('reads a range given end first as the span it covers', async () => {
    // `vscode.Range` puts its ends in document order, so writing a range
    // backwards neither hides an overlap nor creates one.
    const editors = createFakeEditor();
    editors._open({ text: 'abcdef' });

    await expect(
      editors.active?.applyEdits([
        { range: { start: at(3), end: at(0) }, text: 'X' },
        { range: { start: at(1), end: at(1) }, text: 'Y' },
      ])
    ).rejects.toThrow('Overlapping ranges are not allowed!');

    await expect(
      editors.active?.applyEdits([
        { range: { start: at(3), end: at(0) }, text: 'X' },
        { range: { start: at(3), end: at(3) }, text: 'Y' },
      ])
    ).resolves.toBe(true);
    expect(editors._text()).toBe('XYdef');
  });

  describe('given a position the document does not have', () => {
    const LONG = Number.MAX_SAFE_INTEGER;
    const place = (line: number, character: number): { line: number; character: number } => ({
      line,
      character,
    });

    it.each([
      ['LF', 'one\ntwo\nthree'],
      ['CRLF', 'one\r\ntwo\r\nthree'],
    ])('reads no further than the end of the line (%s)', (_name, text) => {
      // The usual way to say "to the end of this line". VS Code moves such a
      // position to the end of the line, not on into the next ones.
      const editors = createFakeEditor();
      editors._open({ text });

      expect(editors.active?.getText({ start: place(0, 0), end: place(0, LONG) })).toBe('one');
      expect(editors.active?.getText({ start: place(1, 1), end: place(1, 99) })).toBe('wo');
      expect(editors.active?.getText({ start: place(2, 0), end: place(99, 0) })).toBe('three');
    });

    it('edits no further than the end of the line', async () => {
      const editors = createFakeEditor();
      editors._open({ text: 'one\r\ntwo' });

      await editors.active?.applyEdits([
        { range: { start: place(0, 0), end: place(0, LONG) }, text: 'ONE' },
      ]);

      expect(editors._text()).toBe('ONE\r\ntwo');
    });

    it('looks for an overlap in what is left of the ranges', async () => {
      // Both end up at the end of the line, where two edits may meet.
      const editors = createFakeEditor();
      editors._open({ text: 'one' });

      await expect(
        editors.active?.applyEdits([
          { range: { start: place(0, 0), end: place(0, 50) }, text: 'ONE' },
          { range: { start: place(0, 40), end: place(0, 60) }, text: '!' },
        ])
      ).resolves.toBe(true);

      expect(editors._text()).toBe('ONE!');
    });

    it('finds the word at the end of the line', () => {
      const editors = createFakeEditor();
      editors._open({ text: 'one two' });

      expect(editors.active?.wordRangeAt(place(0, LONG))).toEqual({
        start: place(0, 4),
        end: place(0, 7),
      });
    });
  });

  it('turns an edit away once the document is closed, and reports no selection', async () => {
    // What a handler holds that awaited something while the user closed the tab.
    const editors = createFakeEditor();
    editors._open({ text: 'abc' });
    const editor = editors.active;
    const selected = vi.fn();
    editors.onDidChangeSelection(selected);
    editors._close();

    await expect(
      editor?.applyEdits([{ range: { start: at(0), end: at(1) }, text: 'X' }])
    ).rejects.toThrow('TextEditor#edit not possible on closed editors');
    editor?.select([{ start: at(1), end: at(2) }]);
    await Promise.resolve();

    expect(editor?.getText()).toBe('abc');
    expect(selected).not.toHaveBeenCalled();
  });
});

describe('the fake commands', () => {
  it('list a command once after it was released and registered again', () => {
    const commands = createFakeCommands();
    commands.register('sample.first', () => undefined);
    const released = commands.register('sample.again', () => undefined);
    commands.registerTextEditor('sample.editor', () => undefined);

    released.dispose();
    commands.register('sample.again', () => undefined);

    // In registration order, so the id that was registered again is last.
    expect(commands.registeredIds).toEqual(['sample.first', 'sample.editor', 'sample.again']);
  });

  it('keep listing a command whose earlier registration is disposed a second time', () => {
    // A `vscode.Disposable` runs once. By the second call the id belongs to a
    // later registration.
    const commands = createFakeCommands();
    const first = commands.register('sample.again', () => undefined);
    first.dispose();
    commands.register('sample.again', () => undefined);

    first.dispose();

    expect(commands.registeredIds).toEqual(['sample.again']);
  });
});
