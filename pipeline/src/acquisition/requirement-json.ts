import type { JsonValue } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";

import type { SourceFieldLocation } from "../data-shapes.js";

const invalidJsonValue = (fieldPath: string, sourcePath: string, received: string): Error =>
  new Error(`Invalid JSON value at ${fieldPath} in ${sourcePath}: ${received}`);

const isArrayIndex = (key: string, length: number): boolean => {
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 && index < length && String(index) === key;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
};

const requireFiniteJsonNumber = (value: number, fieldPath: string, sourcePath: string): number => {
  if (Number.isFinite(value)) {
    return value;
  }
  throw invalidJsonValue(fieldPath, sourcePath, "non-finite number");
};

const toJsonContainer = (
  value: object,
  { fieldPath, sourcePath }: SourceFieldLocation,
  activeObjects: Mutable<Set<object>>,
): JsonValue => {
  if (Array.isArray(value)) {
    validateJsonArray(value, fieldPath, sourcePath);
    return value.map((entry, index) =>
      toJsonValue(entry, { fieldPath: `${fieldPath}[${index}]`, sourcePath }, activeObjects),
    );
  }
  if (!isPlainRecord(value)) {
    throw invalidJsonValue(fieldPath, sourcePath, "non-record object");
  }
  validateJsonRecord(value, fieldPath, sourcePath);

  const result: Record<string, JsonValue> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = toJsonValue(
      entry,
      { fieldPath: `${fieldPath}.${key}`, sourcePath },
      activeObjects,
    );
  }
  return result;
};

const requireInactiveJsonObject = (
  value: unknown,
  { fieldPath, sourcePath }: SourceFieldLocation,
  activeObjects: ReadonlySet<object>,
): object => {
  if (value === null || typeof value !== "object") {
    throw invalidJsonValue(fieldPath, sourcePath, typeof value);
  }
  if (activeObjects.has(value)) {
    throw invalidJsonValue(fieldPath, sourcePath, "cyclic value");
  }
  return value;
};

const toJsonValue = (
  value: unknown,
  location: SourceFieldLocation,
  activeObjects: Mutable<Set<object>>,
): JsonValue => {
  const { fieldPath, sourcePath } = location;
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return requireFiniteJsonNumber(value, fieldPath, sourcePath);
  }
  const object = requireInactiveJsonObject(value, location, activeObjects);
  activeObjects.add(object);
  try {
    return toJsonContainer(object, location, activeObjects);
  } finally {
    activeObjects.delete(object);
  }
};

const validateJsonArray = (
  value: readonly unknown[],
  fieldPath: string,
  sourcePath: string,
): void => {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw invalidJsonValue(fieldPath, sourcePath, "symbol property");
  }
  for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(value, index)) {
      throw invalidJsonValue(`${fieldPath}[${index}]`, sourcePath, "sparse array");
    }
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key !== "length" && !isArrayIndex(key, value.length)) {
      throw invalidJsonValue(fieldPath, sourcePath, "extra array property");
    }
  }
};

const validateJsonRecord = (
  value: Readonly<Record<string, unknown>>,
  fieldPath: string,
  sourcePath: string,
): void => {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw invalidJsonValue(fieldPath, sourcePath, "symbol property");
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!Object.prototype.propertyIsEnumerable.call(value, key)) {
      throw invalidJsonValue(`${fieldPath}.${key}`, sourcePath, "non-enumerable property");
    }
  }
};

export { isPlainRecord, toJsonValue };
