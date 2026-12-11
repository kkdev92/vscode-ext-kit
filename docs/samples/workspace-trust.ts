import { Workspace, defineModule, type Logger } from '@kkdev92/vscode-ext-kit';

// Stands in for work the workspace's own files decide: a tool path taken from
// a workspace setting, a script to run, a presets file to read.
function loadPresets(logger: Logger): void {
  logger.info('presets loaded');
}

export const presetsModule = defineModule('presets', (module): undefined => {
  module.hostedServices.add({
    id: 'presets.loader',
    inject: { workspace: Workspace },
    start: (context, { workspace }) => {
      // An extension that supports Restricted Mode runs whether or not the
      // workspace is trusted, so trust is asked about before the work, not
      // assumed from having been activated.
      if (workspace.isTrusted()) {
        loadPresets(context.logger);
      }
      // Trust can be granted while the extension is running. This is where it
      // does what it held back.
      const subscription = workspace.onDidGrantTrust(() => {
        loadPresets(context.logger);
      });
      context.signal.addEventListener('abort', () => {
        subscription.dispose();
      });
    },
  });

  return undefined;
});
