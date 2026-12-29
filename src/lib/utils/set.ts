import type { Mutable } from "#lib/utils/mutable.js";

/** `set.has` for any string, narrowing it to the set's member type when it's a member. */
const hasMember = <Value extends string>(
  set: ReadonlySet<Value>,
  value: string,
): value is Value => {
  const members: ReadonlySet<string> = set;
  return members.has(value);
};

/** Adds every value of `source` to `target` and returns how many were not already there. */
const unionInto = <Value>(target: Mutable<Set<Value>>, source: Iterable<Value>): number => {
  const before = target.size;
  for (const value of source) {
    target.add(value);
  }
  return target.size - before;
};

export { hasMember, unionInto };
