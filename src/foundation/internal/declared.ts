/**
 * Passes a declaration on, or throws when it is `undefined`.
 *
 * The types exclude `undefined`, and a bundler produces it: files that import
 * each other still run one after the other, so the first of them reads what the
 * second has not declared yet. Left alone, that fails later on a property of
 * `undefined`, with nothing to say which declaration it was.
 *
 * @param what - The start of the sentence, up to "is undefined"
 */
export function declared<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new TypeError(
      `${what} is undefined. Files that import each other are the usual cause: ` +
        'one of them runs before the other has declared it.'
    );
  }
  return value;
}
