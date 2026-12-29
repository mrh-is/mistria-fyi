/** A compile-time read-only view, including collections and nested records. */
export type DeepReadonly<Value> = Value extends
  | bigint
  | boolean
  | null
  | number
  | string
  | symbol
  | undefined
  ? Value
  : Value extends ReadonlySet<infer Item>
    ? ReadonlySet<DeepReadonly<Item>>
    : Value extends ReadonlyMap<infer MapKey, infer MapValue>
      ? ReadonlyMap<DeepReadonly<MapKey>, DeepReadonly<MapValue>>
      : Value extends object
        ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
        : Value;
