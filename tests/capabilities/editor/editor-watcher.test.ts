/**
 * Mixed unit/Test Host suite for declared editor watchers. The unit part
 * drives the engine over `EditorService` and `FakeEditor` and protects what a
 * batch holds (one entry per kind and document, in the order things last
 * happened, and one for the active editor), what is kept out (other languages,
 * changes that carry no text, channels of the Output panel), the two bounds on
 * waiting, teardown and transactional construction. The Test Host part
 * protects the declaration: each batch runs as an operation with its
 * dependencies and is typed by the kinds the watcher listed, a failing handler
 * is logged, and the watcher stops with the application. The order events
 * arrive in is the port's, pinned by its contract suite; a failure here is
 * about what the engine does with them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApplication } from '../../../src/foundation/application/application.js';
import { compileApplication } from '../../../src/foundation/application/plan.js';
import { defineModule } from '../../../src/foundation/modules/definition.js';
import type { PlatformRegistration, TextRange } from '../../../src/foundation/platform/ports.js';
import { serviceToken } from '../../../src/foundation/services/token.js';
import { createEditorService } from '../../../src/capabilities/editor/editor.js';
import type { EditorService } from '../../../src/capabilities/editor/editor.js';
import { createManagedEditorWatcher } from '../../../src/capabilities/editor/editor-watcher.js';
import type {
  EditorWatcherEvent,
  EditorWatcherEventType,
  EditorWatcherOptions,
} from '../../../src/capabilities/editor/editor-watcher.js';
import { createFakeCommands } from '../../../src/testing/fakes/fake-commands.js';
import { createFakeEditor } from '../../../src/testing/fakes/fake-editor.js';
import type { FakeEditor } from '../../../src/testing/fakes/fake-editor.js';
import { createFakeEnvironment } from '../../../src/testing/fakes/fake-environment.js';
import { createTestHost } from '../../../src/testing/test-host.js';

afterEach(() => {
  vi.useRealTimers();
});

const SAMPLE = 'file:/workspace/sample.ts';
const NOTES = 'file:/workspace/notes.md';
const OUTPUT = 'output:extension-output-sample';

const EVERY_KIND: readonly EditorWatcherEventType[] = [
  'active',
  'selection',
  'open',
  'change',
  'save',
  'close',
];

const at = (line: number, character: number): TextRange => ({
  start: { line, character },
  end: { line, character },
});

/** Types one character at the start of a document. */
const typeIn = (capability: FakeEditor, uri: string, text = 'x'): void => {
  capability._edit([{ range: at(0, 0), text }], { uri });
};

/** The last segment of a URI's path: enough to tell the documents here apart. */
const nameOf = (uri: { readonly path: string }): string => uri.path.split('/').at(-1) ?? uri.path;

/** One entry of a batch as text: its kind, and the document it is about. */
const describeEvent = (event: EditorWatcherEvent): string => {
  if (event.type === 'active') {
    return `active ${event.editor === undefined ? 'none' : nameOf(event.editor.document.uri)}`;
  }
  if (event.type === 'selection') {
    return `selection ${nameOf(event.editor.document.uri)}`;
  }
  return `${event.type} ${nameOf(event.document.uri)}`;
};

interface Watching {
  readonly capability: FakeEditor;
  readonly editors: ReturnType<typeof createEditorService>;
  /** Every batch delivered so far, as {@link describeEvent} writes its entries. */
  readonly batches: string[][];
  /** The same batches as they were handed over. */
  readonly delivered: (readonly EditorWatcherEvent[])[];
  readonly watcher: { dispose(): void };
}

/**
 * A watcher over a fake with `sample.ts` in the active editor and `notes.md`
 * loaded behind it. Both are there before the watcher is, so the first batch
 * holds only what a test does.
 */
function watch(options: EditorWatcherOptions): Watching {
  vi.useFakeTimers();
  const capability = createFakeEditor();
  capability._open({ text: 'one\ntwo' });
  capability._open({ uri: NOTES, text: '# Notes\nbody', languageId: 'markdown', show: false });
  const editors = createEditorService(capability);
  const batches: string[][] = [];
  const delivered: (readonly EditorWatcherEvent[])[] = [];
  const watcher = createManagedEditorWatcher(editors, options, (events) => {
    delivered.push(events);
    batches.push(events.map(describeEvent));
  });
  return { capability, editors, batches, delivered, watcher };
}

describe('createManagedEditorWatcher', () => {
  it('waits for the editor to go quiet, then delivers one batch', () => {
    const { capability, batches, watcher } = watch({ events: ['change'], debounceDelay: 100 });

    typeIn(capability, SAMPLE);
    vi.advanceTimersByTime(60);
    typeIn(capability, SAMPLE);
    // 120 ms after the first edit, 60 ms after the second: not quiet yet.
    vi.advanceTimersByTime(60);
    expect(batches).toEqual([]);

    vi.advanceTimersByTime(40);

    expect(batches).toEqual([['change sample.ts']]);
    watcher.dispose();
  });

  it('waits 100 ms when no delay is given', () => {
    const { capability, batches, watcher } = watch({ events: ['change'] });

    typeIn(capability, SAMPLE);
    vi.advanceTimersByTime(99);
    expect(batches).toEqual([]);

    vi.advanceTimersByTime(1);

    expect(batches).toEqual([['change sample.ts']]);
    watcher.dispose();
  });

  it('keeps one entry per kind and document, in the order things last happened', () => {
    const { capability, batches, watcher } = watch({ events: ['change', 'save'] });

    typeIn(capability, SAMPLE);
    typeIn(capability, NOTES);
    capability._save(NOTES);
    // The sample changes again, so its change is now the latest thing: it
    // moves behind the save of the notes instead of staying first.
    typeIn(capability, SAMPLE);
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['change notes.md', 'save notes.md', 'change sample.ts']]);
    watcher.dispose();
  });

  it('hands over the documents the service hands out', () => {
    const { capability, editors, delivered, watcher } = watch({ events: ['change', 'selection'] });

    typeIn(capability, NOTES);
    capability._select([at(1, 2)], { uri: SAMPLE });
    vi.advanceTimersByTime(100);

    const [change, selection] = delivered[0] ?? [];
    if (change?.type !== 'change' || selection?.type !== 'selection') {
      throw new Error(`expected a change and a selection, got ${JSON.stringify(delivered)}`);
    }
    const notes = editors.documents().find((document) => nameOf(document.uri) === 'notes.md');
    expect(notes).toBeDefined();
    expect(change.document).toBe(notes);
    // Live, not a snapshot: the handler reads the text as it is now.
    typeIn(capability, NOTES, '> ');
    expect(change.document.text()).toBe('> x# Notes\nbody');
    // `currentLine` is the service's helper, so the editor was converted too.
    expect(selection.editor.currentLine()).toBe('two');
    watcher.dispose();
  });

  it('reports where the focus ended up, once', () => {
    const { capability, batches, watcher } = watch({ events: ['active'] });

    // Two changes on the port: to no editor, then to the notes.
    capability._focus(NOTES);
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['active notes.md']]);
    watcher.dispose();
  });

  it('reports the focus leaving every editor', () => {
    const { capability, delivered, batches, watcher } = watch({ events: ['active'] });

    capability._focus(undefined);
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['active none']]);
    expect(delivered[0]?.[0]).toEqual({ type: 'active', editor: undefined });
    watcher.dispose();
  });

  it('reports an editor whose selections moved once, however often they did', () => {
    const { capability, batches, watcher } = watch({ events: ['selection'] });

    capability._select([at(0, 1)]);
    capability._select([at(0, 2)]);
    capability._select([at(1, 1)], { uri: NOTES });
    capability._select([at(1, 0)]);
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['selection notes.md', 'selection sample.ts']]);
    watcher.dispose();
  });

  it('leaves out a change that carries no text', () => {
    const { capability, batches, watcher } = watch({ events: ['change'] });

    // The first edit of a saved document: the text changes, then the document
    // turns unsaved, which the port reports as a second change with no spans.
    typeIn(capability, SAMPLE);
    vi.advanceTimersByTime(100);
    expect(batches).toEqual([['change sample.ts']]);

    // Saving is two more of those and no change of text at all.
    capability._save();
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['change sample.ts']]);
    watcher.dispose();
  });

  it('keeps only the languages asked for', () => {
    const { capability, batches, watcher } = watch({
      events: ['change', 'save', 'selection'],
      languages: ['markdown'],
    });

    typeIn(capability, SAMPLE);
    capability._save(SAMPLE);
    capability._select([at(0, 1)], { uri: SAMPLE });
    vi.advanceTimersByTime(100);
    expect(batches).toEqual([]);

    typeIn(capability, NOTES);
    capability._save(NOTES);
    capability._select([at(0, 1)], { uri: NOTES });
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['change notes.md', 'save notes.md', 'selection notes.md']]);
    watcher.dispose();
  });

  it('reads the language when the event happens', () => {
    // A change of language is the document closing in the old language and
    // opening in the new one, so each side hears the half that is its own.
    const leaving = watch({ events: ['open', 'close'], languages: ['typescript'] });
    leaving.capability._setLanguage('markdown', SAMPLE);
    vi.advanceTimersByTime(100);
    expect(leaving.batches).toEqual([['close sample.ts']]);
    leaving.watcher.dispose();

    const arriving = watch({ events: ['open', 'close'], languages: ['markdown'] });
    arriving.capability._setLanguage('markdown', SAMPLE);
    vi.advanceTimersByTime(100);
    expect(arriving.batches).toEqual([['open sample.ts']]);
    arriving.watcher.dispose();
  });

  it('does not filter the active editor by language', () => {
    const { capability, batches, watcher } = watch({
      events: ['active'],
      languages: ['markdown'],
    });

    capability._focus(NOTES);
    vi.advanceTimersByTime(100);
    // Back to the TypeScript file: a handler that follows Markdown has to
    // hear that the focus left it.
    capability._focus(SAMPLE);
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['active notes.md'], ['active sample.ts']]);
    watcher.dispose();
  });

  it('hears nothing of an Output channel but the focus moving to it', () => {
    const { capability, batches, watcher } = watch({ events: EVERY_KIND });

    // A channel becoming visible is a document opening, each line written to
    // it is a change, and a log channel moves its selection as it grows.
    capability._open({ uri: OUTPUT, text: '', languageId: 'Log', show: false });
    typeIn(capability, OUTPUT, 'one line\n');
    capability._select([at(1, 0)], { uri: OUTPUT, kind: undefined });
    capability._save(OUTPUT);
    vi.advanceTimersByTime(100);
    expect(batches).toEqual([]);

    capability._focus(OUTPUT);
    vi.advanceTimersByTime(100);
    expect(batches).toEqual([['active extension-output-sample']]);

    // Hidden again: the channel closes and the focus goes with it.
    capability._close(OUTPUT);
    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['active extension-output-sample'], ['active none']]);
    watcher.dispose();
  });

  it('reports every document that stood at one URI, the ones replaced included', () => {
    const { capability, delivered, batches, watcher } = watch({ events: ['open', 'close'] });

    // The document at the URI is replaced, and so is its replacement: three
    // documents at one URI inside one window.
    capability._open({ uri: NOTES, text: 'second', languageId: 'markdown', show: false });
    capability._open({ uri: NOTES, text: 'third', languageId: 'markdown', show: false });
    vi.advanceTimersByTime(100);

    // Keyed by URI, the second close would have taken the place of the first,
    // and a handler would never hear that the document it was holding is gone.
    expect(batches).toEqual([
      ['close notes.md', 'open notes.md', 'close notes.md', 'open notes.md'],
    ]);
    const documents = (delivered[0] ?? []).map((event) =>
      event.type === 'open' || event.type === 'close' ? event.document : undefined
    );
    const [first, second, secondAgain, third] = documents;
    expect(new Set(documents).size).toBe(3);
    expect(first?.isClosed).toBe(true);
    expect(second).toBe(secondAgain);
    expect(second?.isClosed).toBe(true);
    expect(third?.isClosed).toBe(false);
    expect(third?.text()).toBe('third');
    watcher.dispose();
  });

  it('delivers on maxWait while the editor never goes quiet', () => {
    const { capability, batches, watcher } = watch({
      events: ['change'],
      debounceDelay: 100,
      maxWait: 250,
    });

    // An edit every 60 ms: never 100 ms of quiet.
    for (let elapsed = 0; elapsed < 240; elapsed += 60) {
      typeIn(capability, SAMPLE);
      vi.advanceTimersByTime(60);
    }
    expect(batches).toEqual([]);

    vi.advanceTimersByTime(10);

    expect(batches).toEqual([['change sample.ts']]);
    watcher.dispose();
  });

  it('keeps waiting for quiet when maxWait is not set', () => {
    const { capability, batches, watcher } = watch({ events: ['change'], debounceDelay: 100 });

    for (let elapsed = 0; elapsed < 1_200; elapsed += 60) {
      typeIn(capability, SAMPLE);
      vi.advanceTimersByTime(60);
    }
    expect(batches).toEqual([]);

    vi.advanceTimersByTime(40);

    expect(batches).toEqual([['change sample.ts']]);
    watcher.dispose();
  });

  it('starts the next batch with what happens during a delivery', () => {
    vi.useFakeTimers();
    const capability = createFakeEditor();
    capability._open({ text: 'one' });
    const batches: string[][] = [];
    const watcher = createManagedEditorWatcher(
      createEditorService(capability),
      { events: ['change'] },
      (events) => {
        batches.push(events.map(describeEvent));
        if (batches.length === 1) {
          // A handler that edits the document it was told about.
          typeIn(capability, SAMPLE, 'y');
        }
      }
    );

    typeIn(capability, SAMPLE);
    vi.advanceTimersByTime(100);
    expect(batches).toEqual([['change sample.ts']]);

    vi.advanceTimersByTime(100);

    expect(batches).toEqual([['change sample.ts'], ['change sample.ts']]);
    watcher.dispose();
  });

  it('throws away a waiting batch when it is disposed, and hears nothing after', () => {
    const { capability, batches, watcher } = watch({ events: EVERY_KIND });

    typeIn(capability, SAMPLE);
    watcher.dispose();
    expect(vi.getTimerCount()).toBe(0);

    typeIn(capability, SAMPLE);
    capability._focus(NOTES);
    capability._save(SAMPLE);
    vi.advanceTimersByTime(1_000);

    expect(batches).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

/** What a stub editor service saw of its six events. */
interface Subscriptions {
  readonly editors: EditorService;
  /** The kinds subscribed to, in order. */
  readonly subscribed: EditorWatcherEventType[];
  /** The kinds whose subscription was ended, in order. */
  readonly ended: EditorWatcherEventType[];
}

/**
 * An editor service that is only its six events, for what the engine does with
 * its subscriptions. `failSubscribe` and `failDispose` name the kinds that
 * throw there.
 */
function stubEditors(
  options: {
    readonly failSubscribe?: readonly EditorWatcherEventType[];
    readonly failDispose?: readonly EditorWatcherEventType[];
  } = {}
): Subscriptions {
  const subscribed: EditorWatcherEventType[] = [];
  const ended: EditorWatcherEventType[] = [];
  const event = (kind: EditorWatcherEventType) => (): PlatformRegistration => {
    if (options.failSubscribe?.includes(kind) === true) {
      throw new Error(`subscribe ${kind} failed`);
    }
    subscribed.push(kind);
    return {
      dispose(): void {
        if (options.failDispose?.includes(kind) === true) {
          throw new Error(`dispose ${kind} failed`);
        }
        ended.push(kind);
      },
    };
  };
  const editors = {
    onDidChangeActive: event('active'),
    onDidChangeSelection: event('selection'),
    onDidOpenDocument: event('open'),
    onDidChangeDocument: event('change'),
    onDidSaveDocument: event('save'),
    onDidCloseDocument: event('close'),
  } as unknown as EditorService;
  return { editors, subscribed, ended };
}

describe('the subscriptions of an editor watcher', () => {
  it('subscribes only to the kinds asked for', () => {
    const { editors, subscribed, ended } = stubEditors();

    const watcher = createManagedEditorWatcher(editors, { events: ['save', 'active'] }, () => {
      throw new Error('nothing happens in this test');
    });
    // In a fixed order, whatever order they were listed in.
    expect(subscribed).toEqual(['active', 'save']);

    watcher.dispose();
    expect(ended).toEqual(['active', 'save']);
  });

  it('subscribes once to a kind listed twice', () => {
    const { editors, subscribed } = stubEditors();

    createManagedEditorWatcher(editors, { events: ['save', 'save'] }, () => undefined).dispose();

    expect(subscribed).toEqual(['save']);
  });

  it('ends the subscriptions already made when a later one throws', () => {
    vi.useFakeTimers();
    const { editors, subscribed, ended } = stubEditors({ failSubscribe: ['save'] });

    expect(() =>
      createManagedEditorWatcher(editors, { events: EVERY_KIND }, () => undefined)
    ).toThrow('subscribe save failed');

    // Everything before the one that threw, released last-made first, and
    // nothing after it attempted.
    expect(subscribed).toEqual(['active', 'selection', 'open', 'change']);
    expect(ended).toEqual(['change', 'open', 'selection', 'active']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports the failure to subscribe, not a failure to clean up after it', () => {
    const { editors, ended } = stubEditors({ failSubscribe: ['close'], failDispose: ['open'] });

    expect(() =>
      createManagedEditorWatcher(editors, { events: EVERY_KIND }, () => undefined)
    ).toThrow('subscribe close failed');

    // The one that would not end did not stop the others from ending.
    expect(ended).toEqual(['save', 'change', 'selection', 'active']);
  });

  it('gives every subscription its turn before reporting one that would not end', () => {
    const { editors, ended } = stubEditors({ failDispose: ['active'] });
    const watcher = createManagedEditorWatcher(editors, { events: EVERY_KIND }, () => undefined);

    expect(() => {
      watcher.dispose();
    }).toThrow('dispose active failed');
    // The first one failing did not strand the five after it.
    expect(ended).toEqual(['selection', 'open', 'change', 'save', 'close']);

    // Nothing is left to end, so a second call has nothing to fail on.
    expect(() => {
      watcher.dispose();
    }).not.toThrow();
  });

  it('reports several that would not end together', () => {
    const { editors, ended } = stubEditors({ failDispose: ['open', 'save'] });
    const watcher = createManagedEditorWatcher(editors, { events: EVERY_KIND }, () => undefined);

    let thrown: unknown;
    try {
      watcher.dispose();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors.map(String)).toEqual([
      'Error: dispose open failed',
      'Error: dispose save failed',
    ]);
    expect(ended).toEqual(['active', 'selection', 'change', 'close']);
  });

  it('delivers nothing through a subscription that would not end', () => {
    vi.useFakeTimers();
    let report: ((editor: undefined) => void) | undefined;
    const editors = {
      onDidChangeActive: (listener: (editor: undefined) => void): PlatformRegistration => {
        report = listener;
        return {
          dispose(): void {
            throw new Error('dispose active failed');
          },
        };
      },
    } as unknown as EditorService;
    const delivered: unknown[] = [];
    const watcher = createManagedEditorWatcher(editors, { events: ['active'] }, (events) => {
      delivered.push(events);
    });
    expect(() => {
      watcher.dispose();
    }).toThrow('dispose active failed');

    // The host still holds the listener, and goes on calling it.
    report?.(undefined);
    vi.advanceTimersByTime(1_000);

    expect(delivered).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('editor watchers through the Test Host', () => {
  const Outline = serviceToken<{ refreshed: string[][] }>('demo.outline');

  it('runs each batch as an operation with injected dependencies', async () => {
    vi.useFakeTimers();
    const operations: string[] = [];
    const sameDocument: boolean[] = [];
    const outline = { refreshed: [] as string[][] };
    const module = defineModule('outline', (builder): undefined => {
      builder.services.singleton(Outline, () => outline);
      builder.editorWatchers.add({
        id: 'outline.refresh',
        events: ['change', 'save'],
        languages: ['markdown'],
        debounceDelay: 50,
        inject: { index: Outline },
        handle: (context, events, { index }) => {
          operations.push(`${context.kind} ${context.name} ${context.id.split(':')[0] ?? ''}`);
          index.refreshed.push(events.map(describeEvent));
          for (const event of events) {
            // The document in a batch is the one the context's own Editors
            // service knows, so a handler can compare the two.
            sameDocument.push(context.editors.document(event.document.uri) === event.document);
          }
        },
      });
      return undefined;
    });

    const host = createTestHost({
      plan: compileApplication({ name: 'sample', modules: [module] }),
    });
    host.editors._open({ uri: NOTES, text: '# Notes', languageId: 'markdown' });
    host.editors._open({ text: 'const one = 1;', show: false });
    await host.start();

    typeIn(host.editors, SAMPLE);
    typeIn(host.editors, NOTES);
    host.editors._save(NOTES);
    await vi.advanceTimersByTimeAsync(50);

    expect(outline.refreshed).toEqual([['change notes.md', 'save notes.md']]);
    expect(operations).toEqual(['editor-watcher editorWatcher:outline.refresh editor-watcher']);
    expect(sameDocument).toEqual([true, true]);
    expect(host.events).toContain('operation.completed');

    await host.stop();
    expect(host.leaks()).toEqual({ registrations: 0, resources: 0, commands: [] });
  });

  it('logs a failing handler instead of surfacing an unhandled rejection', async () => {
    vi.useFakeTimers();
    const module = defineModule('outline', (builder): undefined => {
      builder.editorWatchers.add({
        id: 'exploding',
        events: ['change'],
        debounceDelay: 10,
        handle: () => {
          throw new Error('handler failed');
        },
      });
      return undefined;
    });
    const host = createTestHost({
      plan: compileApplication({ name: 'sample', modules: [module] }),
    });
    host.editors._open({ text: 'one' });
    await host.start();

    typeIn(host.editors, SAMPLE);
    await vi.advanceTimersByTimeAsync(10);

    expect(host.logs.at('error')).toHaveLength(1);
    expect(host.events).toContain('operation.failed');
    await host.stop();
  });

  it('stops with the application, a waiting batch included', async () => {
    vi.useFakeTimers();
    const handled: string[][] = [];
    const module = defineModule('outline', (builder): undefined => {
      builder.editorWatchers.add({
        id: 'outline.refresh',
        events: ['change'],
        debounceDelay: 50,
        handle: (_context, events) => {
          handled.push(events.map(describeEvent));
        },
      });
      return undefined;
    });
    const host = createTestHost({
      plan: compileApplication({ name: 'sample', modules: [module] }),
    });
    host.editors._open({ text: 'one' });
    await host.start();

    typeIn(host.editors, SAMPLE);
    await host.stop();
    // The batch that was waiting has no timer left to deliver it.
    expect(vi.getTimerCount()).toBe(0);

    typeIn(host.editors, SAMPLE);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(handled).toEqual([]);
    expect(host.events).not.toContain('operation.started');
  });

  it('listens on the host only for the kinds declared, and only while it runs', async () => {
    // The fake, with every `onDid…` subscription held on it listed by name
    // for as long as it is held.
    const listening: string[] = [];
    const editors = new Proxy(createFakeEditor(), {
      get(target, key, receiver): unknown {
        const member: unknown = Reflect.get(target, key, receiver);
        if (typeof key !== 'string' || !key.startsWith('onDid') || typeof member !== 'function') {
          return member;
        }
        return (listener: unknown): PlatformRegistration => {
          const registration = Reflect.apply(member, target, [listener]) as PlatformRegistration;
          listening.push(key);
          return {
            dispose(): void {
              const index = listening.indexOf(key);
              if (index !== -1) {
                listening.splice(index, 1);
              }
              registration.dispose();
            },
          };
        };
      },
    });
    const module = defineModule('outline', (builder): undefined => {
      builder.editorWatchers.add({
        id: 'outline.refresh',
        events: ['save', 'change'],
        handle: () => undefined,
      });
      return undefined;
    });
    const application = createApplication({
      plan: compileApplication({ name: 'sample', modules: [module] }),
      capabilities: {
        commands: createFakeCommands(),
        environment: createFakeEnvironment({}),
        editors,
      },
    });
    expect(listening).toEqual([]);

    await application.activate({ subscriptions: [] });
    expect(listening).toEqual(['onDidChangeDocument', 'onDidSaveDocument']);

    await application.deactivate();
    expect(listening).toEqual([]);
  });

  it('types a batch by the kinds the watcher listed', () => {
    // What this protects is checked by the compiler: each `@ts-expect-error`
    // below is an error of its own once the line under it starts to compile.
    const read: unknown[] = [];
    const declare = (): unknown =>
      defineModule('outline', (builder): undefined => {
        builder.editorWatchers.add({
          id: 'documents',
          events: ['open', 'change', 'save', 'close'],
          handle: (_context, events) => {
            // Every kind listed is about a document, so there is one to read
            // without asking which kind an entry is.
            read.push(...events.map((event) => event.document.uri));
          },
        });
        builder.editorWatchers.add({
          id: 'editors',
          events: ['active', 'selection'],
          handle: (_context, events) => {
            for (const event of events) {
              read.push(event.editor);
              // @ts-expect-error neither kind listed has a document
              read.push(event.document);
            }
          },
        });
        builder.editorWatchers.add({
          id: 'both',
          events: ['active', 'save'],
          handle: (_context, events) => {
            for (const event of events) {
              // @ts-expect-error the entry for the active editor has no document
              read.push(event.document);
              if (event.type === 'save') {
                read.push(event.document.uri);
              }
            }
          },
        });
        // A list built somewhere else is not known kind by kind, so its
        // handler is handed every kind there is.
        const listed: EditorWatcherEventType[] = ['save'];
        builder.editorWatchers.add({
          id: 'listed',
          events: listed,
          handle: (_context, events) => {
            for (const event of events) {
              // @ts-expect-error the list could hold a kind with no document
              read.push(event.document);
            }
          },
        });
        return undefined;
      });

    expect(declare).not.toThrow();
  });

  it('rejects a watcher that lists no events where it is declared', () => {
    const declare = (): unknown =>
      defineModule('outline', (builder): undefined => {
        builder.editorWatchers.add({ id: 'idle', events: [], handle: () => undefined });
        return undefined;
      });

    expect(declare).toThrow(TypeError);
    expect(declare).toThrow(
      'Editor watcher "idle" in module "outline" lists no events, so it would never run.'
    );
  });

  it('does not start on a host with no editors capability, and names the watcher', async () => {
    const module = defineModule('outline', (builder): undefined => {
      builder.editorWatchers.add({
        id: 'outline.refresh',
        events: ['save'],
        handle: () => undefined,
      });
      return undefined;
    });
    const application = createApplication({
      plan: compileApplication({ name: 'sample', modules: [module] }),
      capabilities: { commands: createFakeCommands(), environment: createFakeEnvironment({}) },
    });

    await expect(application.activate({ subscriptions: [] })).rejects.toThrow(
      'Editor watcher "outline.refresh" needs an editors capability, ' +
        'but none was supplied to createApplication.'
    );
  });
});
