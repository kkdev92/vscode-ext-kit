import {
  defineCommandContract,
  defineModule,
  serviceToken,
  Webviews,
  type ManagedWebviewPanel,
  type WebviewContentOptions,
  type WebviewService,
} from '@kkdev92/vscode-ext-kit';

const VIEW_TYPE = 'sample.report';

// Needed where the panel is opened and where VS Code brings it back, so it is
// written down once.
const CONTENT: WebviewContentOptions = { enableScripts: true, localResourceRoots: ['media'] };

/** The one report panel, whether it was opened here or came back with the window. */
class ReportPanel {
  readonly #webviews: WebviewService;
  #panel: ManagedWebviewPanel | undefined;

  constructor(webviews: WebviewService) {
    this.#webviews = webviews;
  }

  async open(): Promise<void> {
    if (this.#panel !== undefined) {
      // To the front of the column it is in, and the user goes on typing.
      this.#panel.reveal(undefined, { preserveFocus: true });
      return;
    }
    await this.fill(
      this.#webviews.openPanel({
        ...CONTENT,
        viewType: VIEW_TYPE,
        title: 'Report',
        icon: 'graph',
        preserveFocus: true,
      })
    );
  }

  async fill(panel: ManagedWebviewPanel): Promise<void> {
    this.#panel = panel;
    panel.onDidDispose(() => {
      this.#panel = undefined;
    });
    await panel.setHtmlFromTemplate('media/report.html', { cspSource: panel.cspSource });
  }

  finished(failures: number): void {
    this.#panel?.patch(
      failures === 0
        ? { title: 'Report', icon: 'pass' }
        : { title: `Report (${String(failures)} failed)`, icon: 'error' }
    );
  }
}

const Report = serviceToken<ReportPanel>('sample.report');

export const OpenReport = defineCommandContract<readonly [], void>({ id: 'sample.openReport' });

export const reportModule = defineModule('report', (module) => {
  module.services.singleton(Report, {
    inject: { webviews: Webviews },
    create: ({ webviews }) => new ReportPanel(webviews),
  });

  module.commands.handle(OpenReport, {
    inject: { report: Report },
    execute: (_context, _args, { report }) => report.open(),
  });

  // Runs when a window reopens with the panel in it.
  module.webviews.restorePanel({
    viewType: VIEW_TYPE,
    inject: { report: Report },
    options: CONTENT,
    restore: (panel, _state, { report }) => report.fill(panel),
  });
});
