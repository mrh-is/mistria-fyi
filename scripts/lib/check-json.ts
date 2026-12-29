/**
 * Checks parsed JSON against the fields a script reads. A value of the wrong type throws an error
 * that names where it is, such as `Expected a string for timings.json.files[0].file, got number`.
 *
 * This file imports nothing outside Node, because CI runs some scripts before `pnpm install`.
 */

/** Returns `value` typed as `Value`, or throws an error that names `path`. */
type Check<Value> = (value: unknown, path: string) => Value;

const typeName = (value: unknown): string => {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "array" : typeof value;
};

const mismatch = (expected: string, value: unknown, path: string): TypeError =>
  new TypeError(`Expected ${expected} for ${path}, got ${typeName(value)}`);

const string: Check<string> = (value, path) => {
  if (typeof value !== "string") {
    throw mismatch("a string", value, path);
  }
  return value;
};

const number: Check<number> = (value, path) => {
  if (typeof value !== "number") {
    throw mismatch("a number", value, path);
  }
  return value;
};

/** Accepts anything, for a field that the script checks where it uses it. */
const anything: Check<unknown> = (value) => value;

const optional =
  <Value>(check: Check<Value>): Check<undefined | Value> =>
  (value, path) =>
    value === undefined ? undefined : check(value, path);

const nullable =
  <Value>(check: Check<Value>): Check<null | Value> =>
  (value, path) =>
    value === null ? value : check(value, path);

const arrayOf =
  <Value>(check: Check<Value>): Check<Value[]> =>
  (value, path) => {
    if (!Array.isArray(value)) {
      throw mismatch("an array", value, path);
    }
    return value.map((entry, index) => check(entry, `${path}[${index}]`));
  };

/** Whether `value` is an object that isn't null or an array. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An object used as a dictionary, with every value checked by `check`. */
const recordOf =
  <Value>(check: Check<Value>): Check<Record<string, Value>> =>
  (value, path) => {
    if (!isRecord(value)) {
      throw mismatch("an object", value, path);
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, check(entry, `${path}.${key}`)]),
    );
  };

/** An object with these fields. Any other field stays on the result, unchecked. */
const object =
  <Value extends object>(fields: { [Key in keyof Value]-?: Check<Value[Key]> }): Check<Value> =>
  (value, path) => {
    if (!isRecord(value)) {
      throw mismatch("an object", value, path);
    }
    const checked: Record<string, unknown> = { ...value };
    for (const [key, check] of Object.entries<Check<unknown>>(fields)) {
      // `value.toString` finds the method every object inherits, so read only the JSON's own fields.
      const present = Object.hasOwn(value, key);
      const field = check(present ? value[key] : undefined, `${path}.${key}`);
      if (present) {
        checked[key] = field;
      }
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the loop checked every field of `Value`
    return checked as Value;
  };

/** Parses `text` & checks the result. `source` names the text in an error, such as its file. */
const parseJson = <Value>(text: string, source: string, check: Check<Value>): Value =>
  check(JSON.parse(text), source);

/** Whether `error` is a Node system error with this code, such as `ENOENT`. */
const hasErrorCode = (error: unknown, code: string): boolean =>
  error instanceof Error && "code" in error && error.code === code;

export {
  anything,
  arrayOf,
  hasErrorCode,
  isRecord,
  nullable,
  number,
  object,
  optional,
  parseJson,
  recordOf,
  string,
};
export type { Check };
