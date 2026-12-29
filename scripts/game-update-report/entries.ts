/**
 * The game-update review report (#121), run as
 * `pnpm run game-update:report -- <baseline-ref> [--skip-sprites] [--out=<file>]`.
 *
 * It compares the tracker data at a baseline Git ref with the working copy & prints, as markdown
 * for the PR comment `docs/game-version-update-protocol.md` requires: the ID inventory by domain
 * (additions & removals), the contract-key changes (top-level keys & each domain's entity fields),
 * & the sprite deltas from the upload dry run. It exits 1 while that dry run lists pending
 * objects, so a report that exits 0 also proves production has every staged sprite. Renames are not
 * inferred: the protocol requires evidence, so the reviewer pairs removals with additions.
 */

type Entries = ReadonlyMap<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The keys of a record-of-entities. Absent is empty (an older version may lack a domain). */
const record = (value: unknown, label: string): Record<string, unknown> => {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    throw new Error(`Expected ${label} to be an object of entries.`);
  }
  return value;
};

const entriesOf = (value: unknown, label: string): Entries =>
  new Map(Object.entries(record(value, label)));

/** A string ID, or a throw: a missing or non-string ID would otherwise collapse to "undefined". */
const idOf = (value: unknown, label: string): string => {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Expected ${label} to be a non-empty string ID.`);
  }
  return value;
};

/** Builds a domain's entries, throwing on a repeated ID rather than silently keeping the last. */
const uniqueEntries = (rows: Iterable<readonly [string, unknown]>, label: string): Entries => {
  const entries = new Map<string, unknown>();
  for (const [id, entry] of rows) {
    if (entries.has(id)) {
      throw new Error(`Expected each ${label} ID to be unique; ${id} repeats.`);
    }
    entries.set(id, entry);
  }
  return entries;
};

/** `parent/child` entries for each child record of `value`. */
const nested = (value: unknown, label: string, childPath: (child: unknown) => unknown): Entries => {
  const entries = new Map<string, unknown>();
  for (const [parentId, parent] of Object.entries(record(value, label))) {
    const children = childPath(parent);
    for (const [childId, child] of Object.entries(record(children, `${label}.${parentId}`))) {
      entries.set(`${parentId}/${childId}`, child);
    }
  }
  return entries;
};

const arrayOf = (value: unknown, label: string): unknown[] => {
  if (!Array.isArray(value)) {
    throw new TypeError(`Expected ${label} to be a list.`);
  }
  return value;
};

/** Code-unit order, so the report never depends on the machine's locale. */
const sorted = (values: Iterable<string>): string[] =>
  [...values].toSorted((left, right) => {
    if (left < right) {
      return -1;
    }
    return left > right ? 1 : 0;
  });

const difference = (from: ReadonlySet<string>, other: ReadonlySet<string>): string[] =>
  sorted([...from].filter((value) => !other.has(value)));

/**
 * The union of the field names of every entry that is an object. A field already present on any
 * baseline entry never shows as added, even when it spreads to more entries.
 */
const fieldNames = (entries: Entries): Set<string> => {
  const names = new Set<string>();
  for (const value of entries.values()) {
    if (isRecord(value)) {
      for (const key of Object.keys(value)) {
        names.add(key);
      }
    }
  }
  return names;
};

export {
  arrayOf,
  difference,
  entriesOf,
  fieldNames,
  idOf,
  isRecord,
  nested,
  record,
  uniqueEntries,
};
export type { Entries };
