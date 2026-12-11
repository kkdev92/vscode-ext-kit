import {
  Editors,
  defineModule,
  serviceToken,
  type OpenDocument,
  type TextContentChange,
} from '@kkdev92/vscode-ext-kit';

interface Outline {
  /** Reads the headings of a document again. */
  rebuild(document: OpenDocument): void;
  /** Moves the headings it has along with an edit, until the next rebuild. */
  shift(document: OpenDocument, changes: readonly TextContentChange[]): void;
  forget(document: OpenDocument): void;
}
const Outline = serviceToken<Outline>('sample.outline');

export const outlineModule = defineModule('outline', (module): undefined => {
  module.services.singleton(Outline, () => ({
    rebuild: () => undefined,
    shift: () => undefined,
    forget: () => undefined,
  }));

  // Reacting once the editor has gone quiet is a declaration. What happened in
  // the quiet window arrives as one batch, each kind once for a document, and
  // the batch runs as an operation: its own id, logger, cancellation signal
  // and resource scope.
  module.editorWatchers.add({
    id: 'outline.refresh',
    events: ['open', 'change', 'close'],
    languages: ['markdown'],
    debounceDelay: 300,
    // Without a bound, typing that never pauses is never delivered; with it,
    // the pending batch goes out at least this often.
    maxWait: 2_000,
    inject: { outline: Outline },
    handle: (context, events, { outline }) => {
      for (const event of events) {
        // Every kind listed is about a document, so every entry has one. It is
        // live: it reads the text as it is now, not as it was at the event.
        if (event.type === 'close') {
          outline.forget(event.document);
        } else {
          outline.rebuild(event.document);
        }
      }
      context.logger.debug('outline refreshed', { count: events.length });
    },
  });

  // Seeing every event as it happens is a subscription on `Editors`. A batch
  // says that a document changed; a listener is told what changed, edit by
  // edit, which is what keeps the line of each heading right in between.
  module.hostedServices.add({
    id: 'outline.shift',
    inject: { editors: Editors, outline: Outline },
    start: (context, { editors, outline }) => {
      const subscription = editors.onDidChangeDocument(({ document, changes }) => {
        // A document that only became unsaved, or saved, reports no spans.
        if (changes.length > 0 && document.languageId === 'markdown') {
          outline.shift(document, changes);
        }
      });
      context.signal.addEventListener('abort', () => {
        subscription.dispose();
      });
    },
  });

  return undefined;
});
