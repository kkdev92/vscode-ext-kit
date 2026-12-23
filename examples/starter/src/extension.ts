import { defineExtension } from '@kkdev92/vscode-ext-kit';

import { notesModule } from './notes.js';

// Exported for the tests, which run this same declaration without VS Code.
export const app = defineExtension({ name: 'Notes', modules: [notesModule] });

export const activate = app.activate;
export const deactivate = app.deactivate;
