/**
 * Pure-data unit suite for `plainText`. Whether a message holds a link is
 * decided by the pattern VS Code itself uses, so the suite checks the result
 * against that pattern rather than against the rule the function follows. What
 * VS Code draws is outside this lane.
 */
import { describe, expect, it } from 'vitest';

import { plainText } from '../../../src/capabilities/ui/plain-text.js';

/**
 * How VS Code finds a link in a message: `LINK_REGEX` in its
 * `src/vs/base/common/linkedText.ts`.
 */
const LINK = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/gi;

const links = (message: string): number => [...message.matchAll(LINK)].length;

const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);

const LINKED = [
  ['a command', 'Could not read [details](command:sample.run).'],
  ['a command with arguments', '[open](command:sample.run?%5B%22a%22%5D)'],
  ['a web page', 'See [the log](https://example.com/log).'],
  ['a file', '[notes](file:///c%3A/notes.txt)'],
  ['a link with a title', '[details](command:sample.run "Show the details")'],
  ['a target in upper case', '[details](COMMAND:sample.run)'],
  ['two links', '[one](https://example.com/1) and [two](https://example.com/2)'],
] as const;

describe('plainText', () => {
  it.each(LINKED)('keeps %s from becoming a link', (_name, message) => {
    // The message does hold a link, or the second line would prove nothing.
    expect(links(message)).toBeGreaterThan(0);
    expect(links(plainText(message))).toBe(0);
  });

  it.each(LINKED)('changes nothing that can be read in %s', (_name, message) => {
    expect(plainText(message).replaceAll(ZERO_WIDTH_SPACE, '')).toBe(message);
  });

  it.each([
    ['an empty message', ''],
    ['a sentence', '3 files were changed.'],
    ['a path', 'C:\\notes\\draft [1] (copy).md could not be opened.'],
    ['brackets the other way round', 'f(x)[0] is out of range.'],
  ])('returns %s as it is', (_name, message) => {
    expect(plainText(message)).toBe(message);
  });

  it('gives the same text when it is applied twice', () => {
    const once = plainText('[a](command:sample.run)[b](command:sample.run)');

    expect(plainText(once)).toBe(once);
  });
});
