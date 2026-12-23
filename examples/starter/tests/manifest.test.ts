import { readFileSync } from 'node:fs';

import { assertManifestMatches, declaredContributions } from '@kkdev92/vscode-ext-kit/testing';
import { it } from 'vitest';

import { app } from '../src/extension.js';

// A command that is only in src never appears in the Command Palette, and one
// that is only in package.json fails when it is run. The error says what to
// change, and has the JSON to paste.
it('has the same commands, settings and views in package.json and in src', () => {
  assertManifestMatches(JSON.parse(readFileSync('package.json', 'utf8')), {
    ...declaredContributions(app.plan),
    keybindings: {},
    engines: true,
  });
});
