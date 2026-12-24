import { readFileSync } from 'node:fs';

import type * as vscode from 'vscode';
import { describe, it, expect, vi } from 'vitest';
import {
  createVSCodeMock,
  ColorThemeKind,
  TextEditorRevealType,
  TimelineItem,
  TimelineTriggerKind,
} from '../../../src/testing/index.js';

/**
 * Direct tests for the parts of `createVSCodeMock` the kit's own runtime never
 * touches, and which are therefore invisible to the scan in
 * `adapter-coverage.test.ts`: APIs a *consumer* extension calls.
 * Enum values are asserted against the real numbers from `@types/vscode`,
 * because a mock enum that disagrees with VS Code makes a test pass against
 * behavior the extension host would never produce.
 *
 * Add focused cases when the public mock gains a value class, namespace state
 * or builder behavior not already exercised by framework adapter tests. Keep
 * the assertions within the mock's documented partial scope; platform behavior
 * outside it belongs in the Extension Host lane.
 */
describe('createVSCodeMock: consumer-facing surface', () => {
  describe('version', () => {
    it('reports the oldest VS Code the package supports', () => {
      const mock = createVSCodeMock(vi);
      const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
        engines: { vscode: string };
      };

      // The mock's value is written out by hand, and the floor moves with
      // `engines.vscode`. This is what notices when the two part: a version
      // below the floor sends code that branches on it down a path no editor
      // the extension can be installed on takes.
      expect(mock.version).toBe(manifest.engines.vscode.replace(/^[^\d]*/, ''));
    });

    it('is distinct from TextDocument.version, which is a document revision', async () => {
      const mock = createVSCodeMock(vi);
      const doc = await mock.workspace.openTextDocument();

      expect(typeof mock.version).toBe('string');
      expect(typeof doc.version).toBe('number');
    });
  });

  it('allows workspace search results to be supplied for a consumer glob', async () => {
    const mock = createVSCodeMock(vi);
    expect(await mock.workspace.findFiles('**/*.log')).toEqual([]);
    const file = mock.Uri.file('/logs/build.log');
    vi.mocked(mock.workspace.findFiles).mockResolvedValueOnce([file]);
    expect(await mock.workspace.findFiles('**/*.log', '**/node_modules/**', 50)).toEqual([file]);
  });

  it('appends fenced code to tree tooltips and supports chaining', () => {
    const mock = createVSCodeMock(vi);
    const tooltip = new mock.MarkdownString('History');
    expect(tooltip.appendCodeblock('item')).toBe(tooltip);
    expect(tooltip.value).toBe('History\n```\nitem\n```\n');
    tooltip.appendCodeblock('  ```\nexample', 'text');
    expect(tooltip.value).toContain('\n````text\n  ```\nexample\n````\n');
  });

  describe('enums', () => {
    it('ColorThemeKind matches the real numeric values', () => {
      expect(ColorThemeKind).toEqual({
        Light: 1,
        Dark: 2,
        HighContrast: 3,
        HighContrastLight: 4,
      });
    });

    it('TextEditorRevealType matches the real numeric values', () => {
      expect(TextEditorRevealType).toEqual({
        Default: 0,
        InCenter: 1,
        InCenterIfOutsideViewport: 2,
        AtTop: 3,
      });
    });

    it('exposes both enums on the module mock', () => {
      const mock = createVSCodeMock(vi);

      expect(mock.ColorThemeKind).toBe(ColorThemeKind);
      expect(mock.TextEditorRevealType).toBe(TextEditorRevealType);
    });

    it('TimelineTriggerKind matches the real numeric values', () => {
      expect(TimelineTriggerKind).toEqual({ Invoke: 1, Automatic: 2 });
      expect(createVSCodeMock(vi).TimelineTriggerKind).toBe(TimelineTriggerKind);
    });
  });

  describe('timeline providers', () => {
    it('reads the first argument of a TimelineItem as VS Code does', () => {
      const mock = createVSCodeMock(vi);
      expect(mock.TimelineItem).toBe(TimelineItem);

      // A string is the label.
      const labelled = new mock.TimelineItem('Saved', 1000);
      expect(labelled).toMatchObject({ label: 'Saved', timestamp: 1000 });
      expect(labelled.resourceUri).toBeUndefined();

      // Anything else is the content of the resource as of the item, and the
      // label is left for VS Code to derive from it.
      const content = mock.Uri.parse('sample-history:/notes.md');
      const versioned = new mock.TimelineItem(content, 2000);
      expect(versioned.resourceUri).toBe(content);
      expect(versioned.label).toBeUndefined();
      expect(versioned.timestamp).toBe(2000);
    });

    it('keeps a registered provider for the test to ask, and asks nothing itself', () => {
      const mock = createVSCodeMock(vi);
      const provider = {
        provideTimeline: vi.fn(() => ({ items: [new mock.TimelineItem('Saved', 1000)] })),
      };

      const registration = mock.workspace.registerTimelineProvider(
        'sample.history',
        'Sample History',
        ['file', 'untitled'],
        provider
      );

      // Same shape as a listener: recover what was registered from the spy.
      const [id, label, scheme, registered] =
        vi.mocked(mock.workspace.registerTimelineProvider).mock.calls[0] ?? [];
      expect([id, label, scheme]).toEqual([
        'sample.history',
        'Sample History',
        ['file', 'untitled'],
      ]);
      expect(registered).toBe(provider);
      expect(provider.provideTimeline).not.toHaveBeenCalled();
      expect(typeof registration.dispose).toBe('function');
    });

    it('does the same for a workspace timeline provider', () => {
      const mock = createVSCodeMock(vi);
      const provider = { provideWorkspaceTimeline: vi.fn(() => undefined) };

      const registration = mock.workspace.registerWorkspaceTimelineProvider(
        'sample.history',
        'Sample History',
        provider
      );

      const [id, label, registered] =
        vi.mocked(mock.workspace.registerWorkspaceTimelineProvider).mock.calls[0] ?? [];
      expect([id, label]).toEqual(['sample.history', 'Sample History']);
      expect(registered).toBe(provider);
      expect(provider.provideWorkspaceTimeline).not.toHaveBeenCalled();
      expect(typeof registration.dispose).toBe('function');
    });
  });

  describe('color theme', () => {
    it('starts on a dark theme', () => {
      const mock = createVSCodeMock(vi);

      expect(mock.window.activeColorTheme.kind).toBe(ColorThemeKind.Dark);
    });

    it('_setColorTheme updates activeColorTheme and notifies listeners', () => {
      const mock = createVSCodeMock(vi);
      const seen: number[] = [];
      mock.window.onDidChangeActiveColorTheme((theme) => seen.push(theme.kind));

      mock.window._setColorTheme(ColorThemeKind.Light);

      expect(mock.window.activeColorTheme.kind).toBe(ColorThemeKind.Light);
      expect(seen).toEqual([ColorThemeKind.Light]);
    });

    it('stops notifying a disposed listener', () => {
      const mock = createVSCodeMock(vi);
      const seen: number[] = [];
      const subscription = mock.window.onDidChangeActiveColorTheme((t) => seen.push(t.kind));

      subscription.dispose();
      mock.window._setColorTheme(ColorThemeKind.HighContrast);

      expect(seen).toEqual([]);
      // The state still moved, only the notification was unsubscribed.
      expect(mock.window.activeColorTheme.kind).toBe(ColorThemeKind.HighContrast);
    });
  });

  describe('file dialogs', () => {
    it('resolve undefined by default, as a cancelled dialog does', async () => {
      const mock = createVSCodeMock(vi);

      await expect(mock.window.showOpenDialog()).resolves.toBeUndefined();
      await expect(mock.window.showSaveDialog()).resolves.toBeUndefined();
    });

    it('record the options they were called with', async () => {
      const mock = createVSCodeMock(vi);

      await mock.window.showOpenDialog({ canSelectMany: false });

      expect(mock.window.showOpenDialog.mock.calls[0]).toEqual([{ canSelectMany: false }]);
    });
  });

  describe('MockFn shape', () => {
    it('exposes mock.results, so the object a factory returned can be asserted on', () => {
      const mock = createVSCodeMock(vi);

      const channel = mock.window.createOutputChannel('demo', { log: true });
      const [firstResult] = mock.window.createOutputChannel.mock.results;

      expect(firstResult?.type).toBe('return');
      expect(firstResult?.value).toBe(channel);
    });

    it('supports the *Once helpers a per-test override relies on', async () => {
      const mock = createVSCodeMock(vi);
      mock.window.showInputBox.mockResolvedValueOnce('first');

      await expect(mock.window.showInputBox()).resolves.toBe('first');
      // Falls back to the default (undefined) once the queued value is spent.
      await expect(mock.window.showInputBox()).resolves.toBeUndefined();
    });
  });
});

// Observable value-class contracts that production adapters depend on. Each
// assertion states the behavior being mirrored; implementation details outside
// these contracts are deliberately not part of the mock.

describe('createVSCodeMock: value-class fidelity', () => {
  describe('Range normalization', () => {
    it('swaps start and end when constructed reversed, as the real Range does', () => {
      const mock = createVSCodeMock(vi);
      const later = new mock.Position(2, 5);
      const earlier = new mock.Position(1, 0);

      const range = new mock.Range(later, earlier);

      expect(range.start).toBe(earlier);
      expect(range.end).toBe(later);
    });

    it('normalizes the numeric-overload form too', () => {
      const mock = createVSCodeMock(vi);

      const range = new mock.Range(3, 4, 1, 2);

      expect(range.start.line).toBe(1);
      expect(range.start.character).toBe(2);
      expect(range.end.line).toBe(3);
      expect(range.end.character).toBe(4);
    });

    it('a reversed Selection keeps anchor/active but exposes normalized start/end', () => {
      const mock = createVSCodeMock(vi);
      const anchor = new mock.Position(2, 0); // where the drag started (later)
      const active = new mock.Position(0, 3); // where the cursor is (earlier)

      const selection = new mock.Selection(anchor, active);

      expect(selection.anchor).toBe(anchor);
      expect(selection.active).toBe(active);
      expect(selection.isReversed).toBe(true);
      // Real vscode: start is always the earlier position.
      expect(selection.start).toBe(active);
      expect(selection.end).toBe(anchor);
    });
  });

  describe('EventEmitter snapshot delivery', () => {
    it('a listener disposing itself mid-fire does not starve later listeners', () => {
      const mock = createVSCodeMock(vi);
      const emitter = new mock.EventEmitter<string>();
      const secondSaw: string[] = [];
      const subscription = emitter.event(() => {
        subscription.dispose(); // one-shot listener
      });
      emitter.event((value) => {
        secondSaw.push(value);
      });

      emitter.fire('first');
      emitter.fire('second');

      // Real vscode delivers each fire to a snapshot of the listeners, so
      // the self-removal must not skip the second listener.
      expect(secondSaw).toEqual(['first', 'second']);
    });
  });

  describe('QuickPick/InputBox subscription disposal', () => {
    it('a disposed onDidAccept subscription stops receiving (QuickPick)', () => {
      const mock = createVSCodeMock(vi);
      const quickPick = mock.window.createQuickPick();
      const listener = vi.fn();
      const subscription = quickPick.onDidAccept(listener);

      subscription.dispose();
      quickPick._accept();

      expect(listener).not.toHaveBeenCalled();
    });

    it('a disposed onDidChangeValue subscription stops receiving (InputBox)', () => {
      const mock = createVSCodeMock(vi);
      const inputBox = mock.window.createInputBox();
      const listener = vi.fn();
      const subscription = inputBox.onDidChangeValue(listener);

      subscription.dispose();
      inputBox._setValue('typed');

      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('Uri fidelity', () => {
    it('joinPath resolves . and .. segments like the real Uri.joinPath', () => {
      const mock = createVSCodeMock(vi);
      const base = mock.Uri.file('/a/b/c.txt');

      const parent = mock.Uri.joinPath(base, '..');
      const sibling = mock.Uri.joinPath(base, '..', 'd.txt');
      const dot = mock.Uri.joinPath(base, '.', 'e');

      expect(parent.path).toBe('/a/b');
      expect(sibling.path).toBe('/a/b/d.txt');
      expect(dot.path).toBe('/a/b/c.txt/e');
    });

    it('parse extracts the scheme instead of hardcoding file', () => {
      const mock = createVSCodeMock(vi);

      const untitled = mock.Uri.parse('untitled:Untitled-1');
      const plain = mock.Uri.parse('/just/a/path');

      expect(untitled.scheme).toBe('untitled');
      expect(untitled.path).toBe('Untitled-1');
      expect(plain.scheme).toBe('file');
    });
  });
});

/**
 * The details a hand-rolled `vscode` stub gets wrong.
 *
 * Each of these is a place where the obvious mock is subtly kinder than the
 * real API, so code passes its tests and fails in an editor.
 */
describe('faithfulness to the real API', () => {
  it('accepts setContext, which no extension registers', async () => {
    // A VS Code built-in. Rejecting it would be the mock lying about the
    // platform, and mirroring a setting into a `when` clause is common enough
    // that every such extension would have to work around it.
    const mock = createVSCodeMock(vi);

    await expect(
      mock.commands.executeCommand('setContext', 'ext.enabled', true)
    ).resolves.toBeUndefined();
    expect(mock.commands.executeCommand).toHaveBeenCalledWith('setContext', 'ext.enabled', true);
  });

  it('unregisters a command once, however often its registration is disposed', async () => {
    // A `vscode.Disposable` runs its callback once. Disposed again after the id
    // was registered a second time, the first registration must leave the new
    // one in place.
    const mock = createVSCodeMock(vi);
    const first = mock.commands.registerCommand('ext.again', () => 'first');
    first.dispose();
    mock.commands.registerCommand('ext.again', () => 'second');
    const editorFirst = mock.commands.registerTextEditorCommand('ext.editorAgain', () => 'first');
    editorFirst.dispose();
    mock.commands.registerCommand('ext.editorAgain', () => 'plain');

    first.dispose();
    editorFirst.dispose();

    await expect(mock.commands.executeCommand('ext.again')).resolves.toBe('second');
    await expect(mock.commands.executeCommand('ext.editorAgain')).resolves.toBe('plain');
    // Still a spy that counts every call.
    expect(first.dispose).toHaveBeenCalledTimes(2);
  });

  it('still rejects a built-in it cannot stand in for', () => {
    // Narrow on purpose: resolving `undefined` for something with real effects
    // would let a test claim it did something it never did.
    const mock = createVSCodeMock(vi);

    return expect(mock.commands.executeCommand('vscode.open')).rejects.toThrow(/not found/u);
  });

  it('carries both halves of the workspace trust API', () => {
    // `isTrusted` alone is a trap. Granting trust restarts the extension host
    // only when some extension's enablement changes, and an extension that
    // declared `untrustedWorkspaces.supported` was already enabled — so it is
    // re-activated only if some *other* extension happens to flip, which it
    // cannot count on. Without this event, whatever an untrusted window
    // declined to read stays unread. The two are the whole stable API; the rest
    // of the trust surface is proposed.
    const mock = createVSCodeMock(vi);

    expect(mock.workspace.isTrusted).toBe(true);
    expect(typeof mock.workspace.onDidGrantWorkspaceTrust).toBe('function');
  });

  it('hands the trust listener back so a test can grant trust', () => {
    const mock = createVSCodeMock(vi);
    mock.workspace.isTrusted = false;

    const reload = vi.fn(() => mock.workspace.isTrusted);
    const subscription = mock.workspace.onDidGrantWorkspaceTrust(reload);

    // Same shape as onDidChangeConfiguration: recover the listener from the
    // spy and drive it, having set up the state it is meant to observe.
    mock.workspace.isTrusted = true;
    const [listener] = vi.mocked(mock.workspace.onDidGrantWorkspaceTrust).mock.calls[0] ?? [];
    listener?.();

    expect(reload).toHaveReturnedWith(true);
    expect(typeof subscription.dispose).toBe('function');
  });

  it('hands the folder listener back so a test can change the folders', () => {
    const mock = createVSCodeMock(vi);
    const names = vi.fn(() => mock.workspace.workspaceFolders?.map((folder) => folder.name));
    const subscription = mock.workspace.onDidChangeWorkspaceFolders(names);

    const folder = { uri: mock.Uri.file('/api') as unknown as vscode.Uri, name: 'api', index: 0 };
    mock.workspace.workspaceFolders = [folder];
    const [listener] = vi.mocked(mock.workspace.onDidChangeWorkspaceFolders).mock.calls[0] ?? [];
    listener?.({ added: [folder], removed: [] });

    expect(names).toHaveReturnedWith(['api']);
    expect(typeof subscription.dispose).toBe('function');
  });

  it('records which configuration subscriptions were released', () => {
    const mock = createVSCodeMock(vi);
    const subscribe = vi.mocked(mock.workspace.onDidChangeConfiguration);

    const kept = subscribe();
    const released = subscribe();
    released.dispose();

    // Both stay in the spy's record, in order; the dispose spies tell them apart.
    expect(subscribe.mock.results[0]?.value).toBe(kept);
    expect(subscribe.mock.results[1]?.value).toBe(released);
    expect(kept.dispose).not.toHaveBeenCalled();
    expect(released.dispose).toHaveBeenCalledTimes(1);
  });

  it("includes workspace.applyEdit — the kit's own editor helpers call it", async () => {
    const mock = createVSCodeMock(vi);
    expect(typeof mock.workspace.applyEdit).toBe('function');
    await expect(mock.workspace.applyEdit(new mock.WorkspaceEdit())).resolves.toBe(true);
  });

  it('parses the scheme out of Uri.parse', () => {
    const mock = createVSCodeMock(vi);
    const uri = mock.Uri.parse('untitled:Untitled-1');
    expect(uri.scheme).toBe('untitled');
    expect(mock.Uri.parse('https://example.com/x').scheme).toBe('https');
  });

  it('detaches an event listener when its subscription is disposed', () => {
    const mock = createVSCodeMock(vi);
    const emitter = new mock.EventEmitter<number>();
    const seen: number[] = [];
    const subscription = emitter.event((value: number) => seen.push(value));

    emitter.fire(1);
    subscription.dispose();
    emitter.fire(2);
    expect(seen).toEqual([1]);
  });

  it('fires onDidHide from hide() and from disposing a visible quick input', () => {
    const mock = createVSCodeMock(vi);

    const quickPick = mock.window.createQuickPick();
    const pickHides = vi.fn();
    quickPick.onDidHide(pickHides);
    quickPick.show();
    quickPick.hide();
    expect(pickHides).toHaveBeenCalledTimes(1);
    quickPick.show();
    quickPick.dispose();
    expect(pickHides).toHaveBeenCalledTimes(2);

    const inputBox = mock.window.createInputBox();
    const inputHides = vi.fn();
    inputBox.onDidHide(inputHides);
    inputBox.show();
    inputBox.dispose();
    expect(inputHides).toHaveBeenCalledTimes(1);
    // Disposing an already-hidden input must not fire again.
    inputBox.dispose();
    expect(inputHides).toHaveBeenCalledTimes(1);
  });
});
