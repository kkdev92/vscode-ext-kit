import {
  Localization,
  StatusBar,
  defineModule,
  serviceToken,
  type Injected,
} from '@kkdev92/vscode-ext-kit';

// The same shape as a module's ambient set: a value, so it can be both injected
// and turned into a type.
const uses = { status: StatusBar, l10n: Localization } as const;
type Services = Injected<typeof uses>;

// A class the module builds rather than a handler the framework calls: the
// logic behind a view, a provider, a listener. It has no `context`, and that is
// where an extension usually goes back to calling `vscode.window` itself. It
// takes the bundle through its constructor instead.
class SaveReporter {
  readonly #services: Services;

  constructor(services: Services) {
    this.#services = services;
  }

  saved(lineCount: number): void {
    const { status, l10n } = this.#services;
    status.flash(l10n.t('Saved {0} lines', String(lineCount)));
  }
}

const Reporter = serviceToken<SaveReporter>('sample.saveReporter');

export const reportingModule = defineModule('reporting', (module): undefined => {
  // Built by the container, so every callback that asks for the token gets the
  // one instance. A service is the one declaration a module's ambient set does
  // not reach, so it names the map as its own `inject`.
  module.services.singleton(Reporter, {
    inject: uses,
    create: (services) => new SaveReporter(services),
  });

  // What listens for a save is a declaration, and its handler asks for the
  // class like anything else would.
  module.editorWatchers.add({
    id: 'sample.saveListener',
    events: ['save'],
    inject: { reporter: Reporter },
    handle: (_context, events, { reporter }) => {
      for (const { document } of events) {
        reporter.saved(document.lineCount);
      }
    },
  });

  return undefined;
});
