type DeepPartial<Value> = Value extends object
  ? { [Key in keyof Value]?: DeepPartial<Value[Key]> }
  : Value;

const deepMerge = <Value extends object>(target: Value, source?: DeepPartial<Value>): Value => {
  if (!source) {
    return target;
  }

  const output = { ...target };

  for (const key of Object.keys(source) as (keyof typeof source)[]) {
    const sourceVal = source[key];
    const targetVal = target[key as unknown as keyof Value];

    if (isObject(sourceVal) && isObject(targetVal)) {
      output[key as unknown as keyof Value] = deepMerge(
        targetVal,
        sourceVal as DeepPartial<typeof targetVal>,
      );
    } else if (sourceVal !== undefined) {
      output[key as unknown as keyof Value] = sourceVal as Value[keyof Value];
    }
  }

  return output;
};

const isObject = (item: unknown): item is Record<PropertyKey, unknown> =>
  typeof item === "object" && item !== null && !Array.isArray(item);

export { deepMerge };
export type { DeepPartial };
