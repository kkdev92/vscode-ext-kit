import { createWebviewRpcClient } from '@kkdev92/vscode-ext-kit/webview-client';

import type { ProjectMessages } from './page-messages.js';

const rpc = createWebviewRpcClient<ProjectMessages>();
const button = document.querySelector('button');
const status = document.querySelector('output');

const show = (text: string): void => {
  if (status !== null) status.textContent = text;
};

rpc.onEvent('counted', (projects) => {
  show(`${String(projects)} projects`);
});

button?.addEventListener('click', (event) => {
  // After a minute the page gives up, and the extension is told to stop.
  rpc.request('rebuild', { force: event.shiftKey }, { timeoutMs: 60_000 }).then(
    (projects) => {
      show(`${String(projects)} projects`);
    },
    (error: unknown) => {
      show(String(error));
    }
  );
});
