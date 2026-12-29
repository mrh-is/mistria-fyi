import { isRecord } from "#lib/utils/record.js";

export interface SourceFieldLocation {
  entityId?: string;
  fieldPath: string;
  sourcePath: string;
}

const location = (context: SourceFieldLocation): string =>
  `${context.entityId ? `${context.entityId}.` : ""}${context.fieldPath} in ${context.sourcePath}`;

export const expectString = (value: unknown, context: SourceFieldLocation): string => {
  if (typeof value !== "string") {
    throw new TypeError(`Expected string for ${location(context)}, got ${typeof value}`);
  }
  return value;
};

export const expectNumber = (value: unknown, context: SourceFieldLocation): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`Expected finite number for ${location(context)}, got ${String(value)}`);
  }
  return value;
};

export const expectRecord = (
  value: unknown,
  context: SourceFieldLocation,
): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw new TypeError(`Expected record for ${location(context)}, got ${typeof value}`);
  }
  return value;
};

export const expectNumberArray = (value: unknown, context: SourceFieldLocation): number[] =>
  expectArray(value, context).map((entry, index) =>
    expectNumber(entry, { ...context, fieldPath: `${context.fieldPath}[${index}]` }),
  );

export const expectArray = (value: unknown, context: SourceFieldLocation): unknown[] => {
  if (!Array.isArray(value)) {
    const loc = context.entityId ? `${context.entityId}.${context.fieldPath}` : context.fieldPath;
    throw new Error(`Expected array for ${loc} in ${context.sourcePath}, got ${typeof value}`);
  }
  return value;
};

export const expectStringArray = (value: unknown, context: SourceFieldLocation): string[] => {
  const loc = context.entityId ? `${context.entityId}.${context.fieldPath}` : context.fieldPath;
  return expectArray(value, context).map((entry, index) => {
    if (typeof entry !== "string") {
      throw new TypeError(
        `Expected string at index ${index} of ${loc} in ${context.sourcePath}, got ${typeof entry}`,
      );
    }
    return entry;
  });
};

export const expectRecordArray = (
  value: unknown,
  context: SourceFieldLocation,
): Record<string, unknown>[] =>
  expectArray(value, context).map((entry, index) =>
    expectRecord(entry, { ...context, fieldPath: `${context.fieldPath}[${index}]` }),
  );

export const expectNonEmptyString = (value: unknown, context: SourceFieldLocation): string => {
  if (typeof value !== "string" || value.trim().length === 0) {
    const loc = context.entityId ? `${context.entityId}.${context.fieldPath}` : context.fieldPath;
    throw new Error(`Expected nonempty string for ${loc} in ${context.sourcePath}`);
  }
  return value;
};

/** `parse(value)`, or `undefined` for a field the game data leaves out. */
export const optional = <T>(value: unknown, parse: (value: unknown) => T): T | undefined =>
  value === undefined ? undefined : parse(value);

/** The string at `table[key]`, or `undefined` when the field is absent. Any other value throws. */
export const optionalString = (
  table: Record<string, unknown> | undefined,
  key: string,
): string | undefined =>
  optional(table?.[key], (value) => expectString(value, { fieldPath: key, sourcePath: "fiddle" }));

/** The number at `table[key]`, or `undefined` when the field is absent. Any other value throws. */
export const optionalNumber = (
  table: Record<string, unknown> | undefined,
  key: string,
): number | undefined =>
  optional(table?.[key], (value) => expectNumber(value, { fieldPath: key, sourcePath: "fiddle" }));

/**
 * The table at a path such as `tableAt(fiddle, "ranching", "animals")`, or `undefined` when any step
 * is absent. A step that holds anything but a table throws.
 */
export const tableAt = (
  root: Record<string, unknown> | undefined,
  ...path: string[]
): Record<string, unknown> | undefined => {
  let table = root;
  for (const [index, key] of path.entries()) {
    const next = table?.[key];
    if (next === undefined) {
      return undefined;
    }
    table = expectRecord(next, {
      fieldPath: path.slice(0, index + 1).join("."),
      sourcePath: "fiddle",
    });
  }
  return table;
};

/**
 * A table of tables as entries, without the game's `default` template entry. An entry that isn't a
 * table throws.
 */
export const tableEntries = (
  table: Record<string, unknown> | undefined,
): [key: string, entry: Record<string, unknown>][] =>
  Object.entries(table ?? {})
    .filter(([key]) => key !== "default")
    .map(([key, entry]) => [key, expectRecord(entry, { fieldPath: key, sourcePath: "fiddle" })]);

/** The tables in an array. Anything but an array holds none. */
export const tablesIn = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((entry) => isRecord(entry)) : [];

/** The strings in an array. Anything but an array holds none. */
export const stringsIn = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];

/** `value` as the member of `allowed` it equals, such as a season. Anything else throws. */
export const expectOneOf = <T extends string>(
  allowed: readonly T[],
  value: unknown,
  fieldPath: string,
): T => {
  const member = allowed.find((candidate) => candidate === value);
  if (member === undefined) {
    throw new TypeError(
      `Expected ${fieldPath} to be one of ${allowed.join(", ")}, got ${JSON.stringify(value)}`,
    );
  }
  return member;
};
