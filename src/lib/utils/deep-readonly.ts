import type { JsonValue } from "#lib/types/acquisition.js";

type Primitive = bigint | boolean | null | number | string | symbol | undefined;

/**
 * A compile-time read-only view, including collections and nested records. Maps come before sets, because a
 * map also matches `ReadonlySet` in the pipeline’s ES2023 library.
 *
 * A whole JSON value keeps its type, because TypeScript can’t expand a type that contains itself.
 */
type DeepReadonly<Value> = [JsonValue] extends [Value] ? Value : ReadonlyMember<Value>;

type ReadonlyMember<Value> = Value extends ((...args: never) => unknown) | Primitive
  ? Value
  : Value extends ReadonlyMap<infer MapKey, infer MapValue>
    ? ReadonlyMap<DeepReadonly<MapKey>, DeepReadonly<MapValue>>
    : Value extends ReadonlySet<infer Item>
      ? ReadonlySet<DeepReadonly<Item>>
      : Value extends object
        ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
        : Value;

export type { DeepReadonly, Primitive };
