/**
 * Tests a string against a pattern, starting from the beginning of the string
 * whatever an earlier test left behind.
 *
 * A global or sticky expression remembers where its last match ended and starts
 * the next test there, so the same input can pass once and fail the next time.
 * A validator has to give one answer per input.
 *
 * @example
 * ```ts
 * const lower = /^[a-z]+$/g;
 * matchesPattern(lower, 'abc'); // true
 * matchesPattern(lower, 'abc'); // true; `lower.test('abc')` would say false here
 * ```
 */
export function matchesPattern(pattern: RegExp, value: string): boolean {
  pattern.lastIndex = 0;
  return pattern.test(value);
}
