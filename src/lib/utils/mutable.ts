import type { JsonValue } from "#lib/types/acquisition.js";

import type { Primitive } from "./deep-readonly.js";

/**
 * Undoes read-only types through objects. The items in an array, set, or map keep their types, and so
 * does a whole JSON value, which code replaces instead of editing.
 *
 * Maps come before sets, because a map also matches `ReadonlySet` in the pipeline’s ES2023 library.
 */
type Writable<Value> = [JsonValue] extends [Value] ? Value : WritableMember<Value>;

type WritableMember<Value> = Value extends ((...args: never) => unknown) | Primitive
  ? Value
  : Value extends ReadonlyMap<infer MapKey, infer MapValue>
    ? Map<MapKey, MapValue>
    : Value extends ReadonlySet<infer Item>
      ? Set<Item>
      : Value extends readonly unknown[]
        ? { -readonly [Key in keyof Value]: Value[Key] }
        : Value extends object
          ? { -readonly [Key in keyof Value]: Writable<Value[Key]> }
          : Value;

/**
 * Marks a value that its holder changes on purpose, such as the parameter in
 * `(draft: Mutable<ProgressState>)`. `typescript/prefer-readonly-parameter-types` allows this type
 * by name. Without `& object`, TypeScript would replace the name with the type it stands for.
 *
 * TypeScript rejects a read-only array, set, or map here, but it accepts an object whose read-only
 * members are all plain fields. Pass such an object only when changing it is intended.
 */
type Mutable<Value> = object & Writable<Value>;

/**
 * Marks a stateful object, such as a store or a session, that its holder uses to change things: its
 * fields can be reassigned, & its methods can change its state. What its fields hold keeps its own
 * type, so this is the narrower choice when `Mutable` would reach too deep.
 */
type Stateful<Value> = { -readonly [Key in keyof Value]: Value[Key] } & object;

/** A deep copy of plain data that the caller may change. A class instance loses its prototype. */
const mutableCopy = <Value>(value: Value): Mutable<Value> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a structured clone is a new, mutable object; its type keeps the readonly modifiers
  structuredClone(value) as Mutable<Value>;

export { mutableCopy };
export type { Mutable, Stateful };
