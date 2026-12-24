// Reading the files of an extension, with an answer a person can act on when one
// is not what it should be.

import { readFileSync } from 'node:fs';

/** Something a person can put right, told in a line and without a stack. */
export class InputError extends Error {}

/**
 * The text of a file, or `undefined` when there is none. It is read right away,
 * rather than looked for and then read: the file can change between the two, and
 * the read is the only check that means anything.
 */
export function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/** A JSON file as `{ text, value }`. `hint` says what to do when there is none. */
export function readJson(path, hint) {
  const text = readText(path);
  if (text === undefined) {
    throw new InputError(`${path} does not exist; ${hint}`);
  }
  try {
    return { text, value: JSON.parse(text) };
  } catch (error) {
    throw new InputError(
      `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/** The indentation a JSON file uses, so writing it back does not reformat it. */
export function indentationOf(text) {
  return /^(?<indent>[ \t]+)"/m.exec(text)?.groups.indent ?? 2;
}
