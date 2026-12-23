import type { TreeItemData } from '@kkdev92/vscode-ext-kit';
import { createTestHost, type TestHost } from '@kkdev92/vscode-ext-kit/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { app } from '../src/extension.js';
import { AddNote, RemoveNote } from '../src/notes.js';

// The extension itself, not a copy of it for testing: what VS Code would run,
// with the input box, the view and the storage played by the Test Host.
let host: TestHost;

beforeEach(async () => {
  host = createTestHost({ plan: app.plan });
  await host.start();
});

afterEach(async () => {
  await host.stop();
});

/** What the view shows, from the top. */
async function shown(): Promise<string[]> {
  const rows: TreeItemData[] = (await host.treeViews.views[0]?.source.getChildren()) ?? [];
  return rows.map((row) => row.label);
}

/** Runs the command, and types this into the box it opens. */
async function add(text: string): Promise<void> {
  host.quickInput._respondWith(text);
  await host.application.commands.execute(AddNote);
}

it('shows a note once it is added', async () => {
  await add('Water the plants');
  await add('Call the bank');

  expect(await shown()).toEqual(['Water the plants', 'Call the bank']);
});

it('adds nothing when the box is closed', async () => {
  host.quickInput._respondWith(undefined);
  await host.application.commands.execute(AddNote);

  expect(await shown()).toEqual([]);
});

it('removes the row whose button is pressed, after asking', async () => {
  await add('Water the plants');
  await add('Call the bank');

  host.notifications._respondWith(0);
  await host.application.commands.execute(RemoveNote, { id: 'Water the plants' });

  expect(await shown()).toEqual(['Call the bank']);
  expect(host.notifications.shown.map((dialog) => dialog.message)).toEqual([
    'Remove "Water the plants"?',
  ]);
});

it('asks which note, when it is run from the Command Palette', async () => {
  await add('Water the plants');
  await add('Call the bank');

  host.quickInput._respondWith('Call the bank');
  host.notifications._respondWith(0);
  await host.application.commands.execute(RemoveNote);

  expect(await shown()).toEqual(['Water the plants']);
});

it('does not ask when the user has turned that off', async () => {
  host.settings._set('notes', 'confirmRemove', 'globalValue', false);
  await add('Water the plants');

  await host.application.commands.execute(RemoveNote, { id: 'Water the plants' });

  expect(await shown()).toEqual([]);
  expect(host.notifications.shown).toEqual([]);
});
