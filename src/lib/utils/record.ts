export type NonEmptyArray<T> = [T, ...T[]];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `Object.hasOwn`, narrowing `key` to the record's own key type, such as an ID from a save file. */
export function hasKey<R extends object>(record: R, key: PropertyKey): key is keyof R {
  return Object.hasOwn(record, key);
}

/** A record with one entry per key, each from `create`. */
export function recordFromKeys<K extends string, V>(
  keys: readonly K[],
  create: (key: K) => V,
): Record<K, V> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the entries hold every key in `keys`; Object.fromEntries widens them to string
  return Object.fromEntries(keys.map((key) => [key, create(key)])) as Record<K, V>;
}

/** Returns `record[key]`, first storing `create()` there when the key is unset. */
export function getOrCreate<K extends PropertyKey, V>(
  record: Partial<Record<K, V>>,
  key: K,
  create: () => V,
): V {
  const existing = record[key];
  if (existing !== undefined) {
    return existing;
  }
  const created = create();
  record[key] = created;
  return created;
}

export function isNonEmptyArray<T>(arr: T[]): arr is NonEmptyArray<T> {
  return arr.length > 0;
}

/** `Array.prototype.map` for a non-empty array, keeping the non-empty guarantee in the type. */
export function mapNonEmpty<T, U>(
  arr: NonEmptyArray<T>,
  callbackfn: (value: T, index: number) => U,
): NonEmptyArray<U> {
  const [first, ...rest] = arr;
  return [callbackfn(first, 0), ...rest.map((value, index) => callbackfn(value, index + 1))];
}

export function recordEntries<R extends Record<string, unknown>>(
  record: R,
): { [K in keyof R]-?: [K, Exclude<R[K], undefined>] }[keyof R][];
export function recordEntries(record: Record<string, unknown>): [string, unknown][] {
  return Object.entries(record).filter(([, value]) => value !== undefined);
}

export function recordKeys<K extends string, T>(record: Record<K, T>): K[] {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.keys widens keys to string; callers pass records typed by exactly the keys they hold
  return Object.keys(record) as K[];
}
export function recordMap<K extends string, T, U>(
  record: Record<K, T>,
  callbackfn: (value: T, key: K, index: number, record: Record<K, T>) => U,
  thisArg?: unknown,
): Record<K, U> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the loop below fills every key before this returns
  const result = {} as Record<K, U>;
  for (const [index, key] of recordKeys(record).entries()) {
    result[key] = callbackfn.call(thisArg, record[key], key, index, record);
  }
  return result;
}
/** The defined values of a record; entries a `Partial` record leaves `undefined` are skipped. */
export function recordValues<R extends object>(record: R): Exclude<R[keyof R], undefined>[];
export function recordValues(record: object): unknown[] {
  const values: unknown[] = Object.values(record);
  return values.filter((value) => value !== undefined);
}
