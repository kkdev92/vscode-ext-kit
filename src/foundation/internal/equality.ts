/**
 * Equality for values that came out of JSON.
 *
 * A setting's value and a manifest's default are both JSON: primitives, arrays
 * and plain objects. The platform hands out a fresh copy on every read, so two
 * reads of an unchanged array setting are never the same object, and identity
 * (`Object.is`) calls every one of them a change. Comparing serialised text
 * instead makes the answer depend on the order an object's keys were written
 * in, which carries no meaning. This compares the contents.
 */

/**
 * Whether two JSON-shaped values have the same contents.
 *
 * Arrays are equal when their entries are, in order. Objects are equal when
 * they have the same own keys with equal values, in any order. Everything else
 * is compared as a primitive, with `NaN` equal to itself.
 *
 * Not for arbitrary object graphs: a cycle would recurse without end, and
 * class instances are compared by their own enumerable keys only.
 *
 * @example
 * ```ts
 * jsonEqual(['a', 'b'], ['a', 'b']); // true
 * jsonEqual({ a: 1, b: 2 }, { b: 2, a: 1 }); // true
 * jsonEqual(['a', 'b'], ['b', 'a']); // false
 * ```
 */
export function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    // Two primitives that are not `===`: equal only when both are NaN.
    return Number.isNaN(left) && Number.isNaN(right);
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((entry, index) => jsonEqual(entry, right[index]))
    );
  }

  const leftKeys = Object.keys(left);
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every(
      (key) =>
        Object.hasOwn(right, key) &&
        jsonEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
    )
  );
}
