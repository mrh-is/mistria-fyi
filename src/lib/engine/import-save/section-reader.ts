import type { DiagnosticIdSource } from "../diagnostic-id-sources.js";
import type { SaveSection, SaveSectionName } from "../save-bundle.js";
import { isSaveSection } from "../save-bundle.js";
import type { Collector } from "./collector.js";
import type { FieldKey } from "./extraction.js";

/** Typed access to one save section; see createSectionReader. */
interface SectionReader {
  /** An object field, or `undefined` when absent or malformed. */
  readonly record: (key: string, fields: readonly FieldKey[]) => SaveSection | undefined;
  /** A list of strings, or `undefined` when absent or not a list; other entries are dropped. */
  readonly stringList: (key: string, fields: readonly FieldKey[]) => string[] | undefined;
  /** An object of string lists, e.g. unlocks keyed by animal; malformed lists are left out. */
  readonly stringListRecord: (
    key: string,
    fields: readonly FieldKey[],
  ) => Record<string, string[]> | undefined;
  /** A raw field for callers that normalize it themselves. */
  readonly value: (key: string) => unknown;
}

// Each reader returns a well-typed value, or `undefined` with a diagnostic when the field is absent
// or malformed, so one malformed field never blocks the rest of the import.

const createSectionReader = (
  name: SaveSectionName,
  section: SaveSection | undefined,
  collector: Collector,
): SectionReader => {
  const value = (key: string): unknown =>
    section && Object.hasOwn(section, key) ? section[key] : undefined;

  const record = (key: string, fields: readonly FieldKey[]): SaveSection | undefined => {
    const path = `${name}.${key}`;
    const raw = value(key);
    if (raw === undefined) {
      collector.report({ code: "absent", path }, fields);
      return undefined;
    }
    if (!isSaveSection(raw)) {
      collector.report({ code: "not-an-object", path }, fields);
      return undefined;
    }
    return raw;
  };

  return {
    record,
    stringList: (key, fields) =>
      readStrings(value(key), { fields, path: `${name}.${key}` }, collector),
    stringListRecord: (key, fields) => {
      const raw = record(key, fields);
      if (!raw) {
        return;
      }
      const result: Record<string, string[]> = {};
      for (const [entryKey, entry] of Object.entries(raw)) {
        const list = readStrings(entry, { fields, path: `${name}.${key}.${entryKey}` }, collector);
        if (list) {
          result[entryKey] = list;
        }
      }
      return result;
    },
    value,
  };
};

const readStrings = (
  raw: unknown,
  { fields, path }: Readonly<{ fields: readonly FieldKey[]; path: string }>,
  collector: Collector,
): string[] | undefined => {
  if (raw === undefined) {
    collector.report({ code: "absent", path }, fields);
    return undefined;
  }
  if (!Array.isArray(raw)) {
    collector.report({ code: "not-a-list", path }, fields);
    return undefined;
  }
  const strings = raw.filter((entry): entry is string => typeof entry === "string");
  reportUnreadableEntries(raw.length - strings.length, { fields, path }, collector);
  return strings;
};

const reportUnreadableEntries = (
  count: number,
  { fields, path }: Readonly<{ fields: readonly FieldKey[]; path: string }>,
  collector: Collector,
): void => {
  if (count > 0) {
    collector.report({ code: "unreadable-entries", count, path }, fields);
  }
};

interface IdListSpec<Value extends string> {
  readonly field: FieldKey;
  readonly isTracked: (id: string) => id is Value;
  readonly isUntracked?: (id: string) => boolean;
  readonly path: DiagnosticIdSource;
}

/**
 * The tracked IDs in `ids`, or `undefined` when the list couldn't be read. Every other ID is
 * untracked when `isUntracked` knows it, and otherwise reported as unrecognized.
 */
const knownIdSet = <Value extends string>(
  ids: readonly string[] | undefined,
  { field, isTracked, path, isUntracked = () => false }: IdListSpec<Value>,
  collector: Collector,
): Set<Value> | undefined => {
  if (!ids) {
    return undefined;
  }
  const result = new Set<Value>();
  for (const id of ids) {
    if (isTracked(id)) {
      result.add(id);
    } else if (isUntracked(id)) {
      collector.untracked(id, [field]);
    } else {
      collector.report({ code: "unknown-id", id, path }, [field]);
    }
  }
  return result;
};

interface ScalarSpec<Value> {
  readonly field: FieldKey;
  readonly isValid: (raw: unknown) => raw is Value;
  readonly path: string;
}

/** A scalar fact, or `undefined` with an `absent` or `invalid-value` diagnostic. */
const readScalar = <Value>(
  raw: unknown,
  { field, isValid, path }: ScalarSpec<Value>,
  collector: Collector,
): undefined | Value => {
  if (raw === undefined) {
    collector.report({ code: "absent", path }, [field]);
    return undefined;
  }
  if (!isValid(raw)) {
    collector.report({ code: "invalid-value", path }, [field]);
    return undefined;
  }
  return raw;
};

export { createSectionReader, knownIdSet, readScalar, reportUnreadableEntries };
export type { SectionReader };
