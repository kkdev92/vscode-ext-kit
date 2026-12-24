import {
  defineModule,
  defineWebviewProtocol,
  s,
  type WebviewRpcSchema,
} from '@kkdev92/vscode-ext-kit';

/** The page shows one file, and saves which. */
interface ViewerMessages extends WebviewRpcSchema {
  hostEvents: { show: string };
  state: { file: string };
}

export const ViewerProtocol = defineWebviewProtocol<ViewerMessages>({
  state: s.object({ file: s.string({ minLength: 1 }) }),
});

export const viewerModule = defineModule('viewer', (module) => {
  module.webviews.restorePanel({
    viewType: 'sample.viewer',
    protocol: ViewerProtocol,
    restore: async (panel, state) => {
      // Checked before this runs: `state` names a file, or there is none to use.
      if (state === undefined) {
        panel.dispose();
        return;
      }
      await panel.setHtmlFromTemplate('media/viewer.html', { cspSource: panel.cspSource });
      panel.rpc.emit('show', state.file);
    },
  });
});
