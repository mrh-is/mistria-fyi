import { hasText } from "#lib/utils/has-text.js";
import { isRecord } from "#lib/utils/record.js";

interface SourceFieldLocation {
  readonly entityId?: string;
  readonly fieldPath: string;
  readonly sourcePath: string;
}

/** Where each parsed table came from, so an error can name the entity & file without a caller's help. */
const TABLE_SOURCES = new WeakMap<object, { path: string; sourcePath: string }>();

/**
 * Records `path` & `sourcePath` for a parsed table and every table & array inside it. `path` is the
 * dotted path from the data root, such as `items.cooking.meals`.
 */
const recordTableSource = (value: unknown, path: string, sourcePath: string): void => {
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      recordTableSource(entry, `${path}[${index}]`, sourcePath);
    }
  } else if (isRecord(value)) {
    TABLE_SOURCES.set(value, { path, sourcePath });
    for (const [key, entry] of Object.entries(value)) {
      recordTableSource(entry, `${path}.${key}`, sourcePath);
    }
  }
};

/** The location of `table[key]`. A table that no parsed file holds, such as a root, has only the key. */
const fieldLocation = (
  table: Readonly<Record<string, unknown>> | undefined,
  key: string,
): SourceFieldLocation => {
  const source = table && TABLE_SOURCES.get(table);
  return source
    ? { fieldPath: `${source.path}.${key}`, sourcePath: source.sourcePath }
    : { fieldPath: key, sourcePath: "fiddle" };
};

/** The `field in file` part of an error message. */
const describeLocation = (context: SourceFieldLocation): string =>
  `${hasText(context.entityId) ? `${context.entityId}.` : ""}${context.fieldPath} in ${context.sourcePath}`;

const expectString = (value: unknown, context: SourceFieldLocation): string => {
  if (typeof value !== "string") {
    throw new TypeError(`Expected string for ${describeLocation(context)}, got ${typeof value}`);
  }
  return value;
};

const expectNumber = (value: unknown, context: SourceFieldLocation): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(
      `Expected finite number for ${describeLocation(context)}, got ${String(value)}`,
    );
  }
  return value;
};

const expectBoolean = (value: unknown, context: SourceFieldLocation): boolean => {
  if (typeof value !== "boolean") {
    throw new TypeError(`Expected boolean for ${describeLocation(context)}, got ${String(value)}`);
  }
  return value;
};

const expectRecord = (
  value: unknown,
  context: SourceFieldLocation,
): Readonly<Record<string, unknown>> => {
  if (!isRecord(value)) {
    throw new TypeError(`Expected record for ${describeLocation(context)}, got ${typeof value}`);
  }
  return value;
};

const expectNumberArray = (value: unknown, context: SourceFieldLocation): number[] =>
  // `Array.from` visits a hole as `undefined`, which then throws. `.map()` would skip it.
  Array.from(expectArray(value, context), (entry, index) =>
    expectNumber(entry, { ...context, fieldPath: `${context.fieldPath}[${index}]` }),
  );

const expectArray = (value: unknown, context: SourceFieldLocation): unknown[] => {
  if (!Array.isArray(value)) {
    const loc = hasText(context.entityId)
      ? `${context.entityId}.${context.fieldPath}`
      : context.fieldPath;
    throw new Error(`Expected array for ${loc} in ${context.sourcePath}, got ${typeof value}`);
  }
  return value;
};

const expectStringArray = (value: unknown, context: SourceFieldLocation): string[] => {
  const loc = hasText(context.entityId)
    ? `${context.entityId}.${context.fieldPath}`
    : context.fieldPath;
  return Array.from(expectArray(value, context), (entry, index) => {
    if (typeof entry !== "string") {
      throw new TypeError(
        `Expected string at index ${index} of ${loc} in ${context.sourcePath}, got ${typeof entry}`,
      );
    }
    return entry;
  });
};

const expectRecordArray = (
  value: unknown,
  context: SourceFieldLocation,
): Readonly<Record<string, unknown>>[] =>
  Array.from(expectArray(value, context), (entry, index) =>
    expectRecord(entry, { ...context, fieldPath: `${context.fieldPath}[${index}]` }),
  );

const expectNonEmptyString = (value: unknown, context: SourceFieldLocation): string => {
  if (typeof value !== "string" || value.trim().length === 0) {
    const loc = hasText(context.entityId)
      ? `${context.entityId}.${context.fieldPath}`
      : context.fieldPath;
    throw new Error(`Expected nonempty string for ${loc} in ${context.sourcePath}`);
  }
  return value;
};

/**
 * `table[key]` read by `parse`, or `undefined` when the field is absent. `parse` gets the field's
 * location for its error message.
 */
const optionalField = <Value>(
  table: Readonly<Record<string, unknown>> | undefined,
  key: string,
  parse: (value: unknown, context: SourceFieldLocation) => Value,
): undefined | Value => {
  const value = table?.[key];
  return value === undefined ? undefined : parse(value, fieldLocation(table, key));
};

/** The string at `table[key]`, or `undefined` when the field is absent. Any other value throws. */
const optionalString = (
  table: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string | undefined => optionalField(table, key, expectString);

/** The number at `table[key]`, or `undefined` when the field is absent. Any other value throws. */
const optionalNumber = (
  table: Readonly<Record<string, unknown>> | undefined,
  key: string,
): number | undefined => optionalField(table, key, expectNumber);

/** The boolean at `table[key]`, or `undefined` when the field is absent. Any other value throws. */
const optionalBoolean = (
  table: Readonly<Record<string, unknown>> | undefined,
  key: string,
): boolean | undefined => optionalField(table, key, expectBoolean);

/**
 * The table at a path such as `tableAt(fiddle, "ranching", "animals")`, or `undefined` when any step
 * is absent. A step that holds anything but a table throws.
 */
const tableAt = (
  root: Readonly<Record<string, unknown>> | undefined,
  ...path: readonly string[]
): Readonly<Record<string, unknown>> | undefined => {
  let table = root;
  for (const [index, key] of path.entries()) {
    const next = table?.[key];
    if (next === undefined) {
      return undefined;
    }
    table = expectRecord(
      next,
      table && TABLE_SOURCES.has(table)
        ? fieldLocation(table, key)
        : { fieldPath: path.slice(0, index + 1).join("."), sourcePath: "fiddle" },
    );
  }
  return table;
};

/**
 * A table of tables as entries, without the game's `default` template entry. An entry that isn't a
 * table throws.
 */
const tableEntries = (
  table: Readonly<Record<string, unknown>> | undefined,
): (readonly [key: string, entry: Readonly<Record<string, unknown>>])[] =>
  Object.entries(table ?? {})
    .filter(([key]) => key !== "default")
    .map(([key, entry]) => [key, expectRecord(entry, fieldLocation(table, key))]);

/**
 * The tables directly inside a table, skipping text, numbers, & other single values. An array throws:
 * it means the game now stores `[[stores.inn]]` where it stored `[stores.inn]`, and skipping it would
 * lose the entity.
 */
const childTables = (
  table: Readonly<Record<string, unknown>>,
): (readonly [key: string, entry: Readonly<Record<string, unknown>>])[] =>
  Object.entries(table).flatMap(([key, entry]) => {
    if (Array.isArray(entry)) {
      expectRecord(entry, fieldLocation(table, key));
    }
    return isRecord(entry) ? [[key, entry]] : [];
  });

/** The tables in an array. Anything but an array holds none. */
const tablesIn = (value: unknown): Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter((entry) => isRecord(entry)) : [];

/** The strings in an array. Anything but an array holds none. */
const stringsIn = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];

/** `value` as the member of `allowed` it equals, such as a season. Anything else throws. */
const expectOneOf = <Value extends string>(
  allowed: readonly Value[],
  value: unknown,
  fieldPath: string,
): Value => {
  const member = allowed.find((candidate) => candidate === value);
  if (member === undefined) {
    throw new TypeError(
      `Expected ${fieldPath} to be one of ${allowed.join(", ")}, got ${JSON.stringify(value)}`,
    );
  }
  return member;
};

export {
  childTables,
  describeLocation,
  expectArray,
  expectBoolean,
  expectNonEmptyString,
  expectNumber,
  expectNumberArray,
  expectOneOf,
  expectRecord,
  expectRecordArray,
  expectString,
  expectStringArray,
  optionalBoolean,
  optionalField,
  optionalNumber,
  optionalString,
  recordTableSource,
  stringsIn,
  tableAt,
  tableEntries,
  tablesIn,
};
export type { SourceFieldLocation };
