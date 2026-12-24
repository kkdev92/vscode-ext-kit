import {
  createWebviewHtml,
  defineCommandContract,
  defineModule,
  escapeHtml,
  generateCSP,
  generateNonce,
  Webviews,
} from '@kkdev92/vscode-ext-kit';

export const ListFiles = defineCommandContract({
  id: 'sample.listFiles',
  title: 'List the Open Files',
});

export const filesModule = defineModule('files', (module) => {
  module.commands.handle(ListFiles, {
    inject: { webviews: Webviews },
    execute: (context, _args, { webviews }) => {
      const panel = webviews.openPanel({
        viewType: 'sample.files',
        title: 'Open files',
        enableScripts: true,
      });
      // `body` goes in as it is, and a file can have a `<` in its name.
      const rows = context.editors
        .documents()
        .map(({ uri }) => `<li>${escapeHtml(uri.fsPath)}</li>`);
      // Only a script that carries this value runs, and it is a new one each time.
      const nonce = generateNonce();
      panel.setHtml(
        createWebviewHtml({
          title: 'Open files',
          csp: generateCSP(panel, { nonce }),
          nonce,
          scripts: [panel.asWebviewUri('media/files.js')],
          body: `<ul>${rows.join('')}</ul>`,
        })
      );
    },
  });
});
