import type { Mutable } from "#lib/utils/mutable.js";

import { compareStrings } from "../../ordering.js";

const readDenseArrayElements = (value: readonly unknown[]): undefined | unknown[] => {
  const values: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor?.enumerable !== true || !("value" in descriptor)) {
      return undefined;
    }
    values.push(descriptor.value);
  }
  return values;
};

const getDenseJsonArrayValues = (value: unknown): undefined | unknown[] => {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    Object.getOwnPropertySymbols(value).length > 0
  ) {
    return undefined;
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const values = readDenseArrayElements(value);
  if (!values) {
    return undefined;
  }
  const validDescriptors = Object.entries(descriptors).every(([key, descriptor]) => {
    if (key === "length") {
      return true;
    }
    const index = Number(key);
    return (
      Number.isInteger(index) &&
      index >= 0 &&
      index < value.length &&
      String(index) === key &&
      descriptor.enumerable === true &&
      "value" in descriptor
    );
  });
  return validDescriptors ? values : undefined;
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isJsonArray = (value: readonly unknown[], active: Mutable<Set<object>>): boolean => {
  const entries = getDenseJsonArrayValues(value);
  if (!entries) {
    return false;
  }
  for (const entry of entries) {
    if (!isJsonValue(entry, active)) {
      return false;
    }
  }
  return true;
};

const isJsonRecord = (value: object, active: Mutable<Set<object>>): boolean => {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    return false;
  }
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(
    (descriptor) =>
      descriptor.enumerable === true &&
      "value" in descriptor &&
      isJsonValue(descriptor.value, active),
  );
};

const isJsonValue = (value: unknown, active: Mutable<Set<object>>): boolean => {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    isFiniteNumber(value)
  ) {
    return true;
  }
  if (typeof value !== "object" || active.has(value)) {
    return false;
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      return isJsonArray(value, active);
    }
    return isJsonRecord(value, active);
  } finally {
    active.delete(value);
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const sortedEntries = (record: Readonly<Record<string, unknown>>): [string, unknown][] =>
  Object.entries(record).toSorted(([left], [right]) => compareStrings(left, right));

export { getDenseJsonArrayValues, isFiniteNumber, isJsonValue, isRecord, sortedEntries };
