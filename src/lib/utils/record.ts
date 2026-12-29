type NonEmptyArray<Value> = [Value, ...Value[]];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `Object.hasOwn`, narrowing `key` to the record's own key type, such as an ID from a save file. */
const hasKey = <Shape extends object>(record: Shape, key: PropertyKey): key is keyof Shape =>
  Object.hasOwn(record, key);

/**
 * `record[key]`, typed as possibly missing. TypeScript types an index into a record as always
 * found, so use this for an ID that the record may not hold.
 */
const lookup = <Key extends string, Value>(
  record: Readonly<Partial<Record<Key, Value>>>,
  key: NoInfer<Key>,
): undefined | Value => (Object.hasOwn(record, key) ? record[key] : undefined);

/** A record with one entry per key, each from `create`. */
const recordFromKeys = <Key extends string, Value>(
  keys: readonly Key[],
  create: (key: Key) => Value,
): Record<Key, Value> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the entries hold every key in `keys`; Object.fromEntries widens them to string
  Object.fromEntries(keys.map((key) => [key, create(key)])) as Record<Key, Value>;

/** Returns `record[key]`, first storing `create()` there when the key is unset. */
const getOrCreate = <Key extends PropertyKey, Value>(
  record: Partial<Record<Key, Value>>,
  key: Key,
  create: () => Value,
): Value => {
  const existing = record[key];
  if (existing !== undefined) {
    return existing;
  }
  const created = create();
  record[key] = created;
  return created;
};

const isNonEmptyArray = <Value>(arr: Value[]): arr is NonEmptyArray<Value> => arr.length > 0;

/** `Array.prototype.map` for a non-empty array, keeping the non-empty guarantee in the type. */
const mapNonEmpty = <Value, Mapped>(
  arr: NonEmptyArray<Value>,
  callbackfn: (value: Value, index: number) => Mapped,
): NonEmptyArray<Mapped> => {
  const [first, ...rest] = arr;
  return [callbackfn(first, 0), ...rest.map((value, index) => callbackfn(value, index + 1))];
};

function recordEntries<Shape extends object>(
  record: Shape,
): { [Key in keyof Shape]-?: [Key, Exclude<Shape[Key], undefined>] }[keyof Shape][];
function recordEntries(record: object): [string, unknown][] {
  return Object.entries(record).filter(([, value]) => value !== undefined);
}

const recordKeys = <Key extends string, Value>(record: Record<Key, Value>): Key[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.keys widens keys to string; callers pass records typed by exactly the keys they hold
  Object.keys(record) as Key[];
const recordMap = <Key extends string, Value, Mapped>(
  record: Record<Key, Value>,
  callbackfn: (value: Value, key: Key, index: number, record: Record<Key, Value>) => Mapped,
  thisArg?: unknown,
): Record<Key, Mapped> => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the loop below fills every key before this returns
  const result = {} as Record<Key, Mapped>;
  for (const [index, key] of recordKeys(record).entries()) {
    result[key] = callbackfn.call(thisArg, record[key], key, index, record);
  }
  return result;
};
/** The defined values of a record; entries a `Partial` record leaves `undefined` are skipped. */
function recordValues<Shape extends object>(
  record: Shape,
): Exclude<Shape[keyof Shape], undefined>[];
function recordValues(record: object): unknown[] {
  const values: unknown[] = Object.values(record);
  return values.filter((value) => value !== undefined);
}

export {
  getOrCreate,
  hasKey,
  isNonEmptyArray,
  isRecord,
  lookup,
  mapNonEmpty,
  recordEntries,
  recordFromKeys,
  recordKeys,
  recordMap,
  recordValues,
};
export type { NonEmptyArray };
