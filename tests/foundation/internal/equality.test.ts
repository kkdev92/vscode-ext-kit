/**
 * Unit suite for the JSON-shaped equality behind setting watches and the
 * manifest check. It pins what counts as "the same value" for data the
 * platform hands out as a fresh copy on every read.
 */
import { describe, expect, it } from 'vitest';

import { jsonEqual } from '../../../src/foundation/internal/equality.js';

describe('jsonEqual', () => {
  it('compares primitives by value', () => {
    expect(jsonEqual(1, 1)).toBe(true);
    expect(jsonEqual('a', 'a')).toBe(true);
    expect(jsonEqual(true, true)).toBe(true);
    expect(jsonEqual(null, null)).toBe(true);
    expect(jsonEqual(undefined, undefined)).toBe(true);
    expect(jsonEqual(Number.NaN, Number.NaN)).toBe(true);

    expect(jsonEqual(1, 2)).toBe(false);
    expect(jsonEqual(1, '1')).toBe(false);
    expect(jsonEqual(0, false)).toBe(false);
    expect(jsonEqual(null, undefined)).toBe(false);
    expect(jsonEqual(null, {})).toBe(false);
    expect(jsonEqual('a', ['a'])).toBe(false);
  });

  it('compares arrays entry by entry, in order', () => {
    expect(jsonEqual(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(jsonEqual([], [])).toBe(true);
    expect(jsonEqual([['a'], { b: 1 }], [['a'], { b: 1 }])).toBe(true);

    expect(jsonEqual(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(jsonEqual(['a'], ['a', 'b'])).toBe(false);
    expect(jsonEqual(['a', undefined], ['a'])).toBe(false);
  });

  it('compares objects by their keys and values, in any key order', () => {
    expect(jsonEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(jsonEqual({ a: { b: [1, 2] } }, { a: { b: [1, 2] } })).toBe(true);

    expect(jsonEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(jsonEqual({ a: 1, b: undefined }, { a: 1, c: undefined })).toBe(false);
  });

  it('does not take an array for an object with the same keys', () => {
    expect(jsonEqual([], {})).toBe(false);
    expect(jsonEqual({ 0: 'a' }, ['a'])).toBe(false);
  });
});
