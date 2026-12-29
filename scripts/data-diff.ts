import "#scripts/lib/require-pinned-node";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { arrayOf, parseJson, recordOf } from "#scripts/lib/check-json";
import type { Check } from "#scripts/lib/check-json";

/**
 * Semantic diff of the generated tracker data (#95), run as `pnpm run data:diff [base-ref]`.
 *
 * Compares `src/lib/data/tracker-data.json` at a Git ref (default `origin/main`) with the working
 * copy and prints one line per added, removed, or changed JSON path, so a regeneration can be
 * reviewed by entity instead of as a reformatted blob. Exits 0 whenever the comparison runs, so
 * pnpm prints no failure banner over the listing, and 1 on an error.
 */

const TRACKER_DATA_PATH = "src/lib/data/tracker-data.json";

type Json = { readonly [key: string]: Json } | boolean | null | number | readonly Json[] | string;

/** Checks that a value holds only what JSON can. */
const json: Check<Json> = (value, path) => {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string" || typeof value === "number") {
    return value;
  }
  return Array.isArray(value) ? arrayOf(json)(value, path) : recordOf(json)(value, path);
};

type Change =
  | { readonly from: Json; readonly kind: "changed"; readonly path: string; readonly to: Json }
  | { readonly kind: "added"; readonly path: string; readonly value: Json }
  | { readonly kind: "removed"; readonly path: string; readonly value: Json };

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

const isObject = (value: Json): value is Record<string, Json> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const keyPath = (parent: string, key: string): string => {
  if (IDENTIFIER.test(key)) {
    return parent === "" ? key : `${parent}.${key}`;
  }
  return `${parent}[${JSON.stringify(key)}]`;
};

const idPath = (parent: string, id: string): string =>
  `${parent}[id=${IDENTIFIER.test(id) ? id : JSON.stringify(id)}]`;

/** The order change between the elements both sides share, keyed or valued alike, if there is one. */
const diffOrder = (path: string, kept: readonly Json[], keptAfter: readonly Json[]): Change[] =>
  kept.some((element, index) => element !== keptAfter[index])
    ? [{ from: kept, kind: "changed", path: `${path || "(root)"} (order)`, to: keptAfter }]
    : [];

/** The array's elements keyed by their unique string `id`, or undefined if they don't all have one. */
const idKeyed = (array: readonly Json[]): Map<string, Json> | undefined => {
  const byId = new Map<string, Json>();
  for (const element of array) {
    const id = isObject(element) ? element.id : undefined;
    if (typeof id !== "string" || byId.has(id)) {
      return undefined;
    }
    byId.set(id, element);
  }
  return byId;
};

/** True when every element is a scalar and none repeats, so the array reads as an ordered set. */
const isScalarSet = (array: readonly Json[]): boolean =>
  array.every((element) => element === null || typeof element !== "object") &&
  new Set(array).size === array.length;

/** Removals, then additions & changes, each side in its own order. `childPath` names an entry. */
const diffMaps = (
  from: ReadonlyMap<string, Json>,
  to: ReadonlyMap<string, Json>,
  childPath: (key: string) => string,
): Change[] => [
  ...[...from]
    .filter(([key]) => !to.has(key))
    .map(([key, value]): Change => ({ kind: "removed", path: childPath(key), value })),
  ...[...to].flatMap(([key, value]): Change[] => {
    const before = from.get(key);
    return before === undefined
      ? [{ kind: "added", path: childPath(key), value }]
      : diffValue(childPath(key), before, value);
  }),
];

const diffScalarSets = (path: string, from: readonly Json[], to: readonly Json[]): Change[] => {
  const before = new Set(from);
  const after = new Set(to);
  const removed = from.filter((element) => !after.has(element));
  const added = to.filter((element) => !before.has(element));
  return [
    ...removed.map((value): Change => ({ kind: "removed", path: `${path}[]`, value })),
    ...added.map((value): Change => ({ kind: "added", path: `${path}[]`, value })),
    ...diffOrder(
      path,
      from.filter((element) => after.has(element)),
      to.filter((element) => before.has(element)),
    ),
  ];
};

const diffByIndex = (path: string, from: readonly Json[], to: readonly Json[]): Change[] => {
  const shared = Math.min(from.length, to.length);
  const childPath = (index: number): string => `${path}[${index}]`;
  return [
    ...from
      .slice(0, shared)
      .flatMap((value, index) => diffValue(childPath(index), value, to[index])),
    ...from
      .slice(shared)
      .map((value, index): Change => ({ kind: "removed", path: childPath(shared + index), value })),
    ...to
      .slice(shared)
      .map((value, index): Change => ({ kind: "added", path: childPath(shared + index), value })),
  ];
};

const diffArrays = (path: string, from: readonly Json[], to: readonly Json[]): Change[] => {
  const fromIds = idKeyed(from);
  const toIds = idKeyed(to);
  if (fromIds && toIds) {
    return [
      ...diffMaps(fromIds, toIds, (id) => idPath(path, id)),
      ...diffOrder(
        path,
        [...fromIds.keys()].filter((id) => toIds.has(id)),
        [...toIds.keys()].filter((id) => fromIds.has(id)),
      ),
    ];
  }
  return isScalarSet(from) && isScalarSet(to)
    ? diffScalarSets(path, from, to)
    : diffByIndex(path, from, to);
};

const diffValue = (path: string, from: Json, to: Json): Change[] => {
  if (isObject(from) && isObject(to)) {
    return diffMaps(new Map(Object.entries(from)), new Map(Object.entries(to)), (key) =>
      keyPath(path, key),
    );
  }
  if (Array.isArray(from) && Array.isArray(to)) {
    return diffArrays(path, from, to);
  }
  return from === to ? [] : [{ from, kind: "changed", path: path === "" ? "(root)" : path, to }];
};

/**
 * Every path-level difference from `from` to `to`. Objects compare by key; arrays of objects with
 * unique string `id`s compare by id and arrays of unique scalars compare as sets, each with one
 * order line for a reorder,, and other arrays compare by index.
 */
const diffJson = (from: Json, to: Json): Change[] => diffValue("", from, to);

const formatChange = (change: Change): string => {
  switch (change.kind) {
    case "added": {
      return `+ ${change.path}: ${JSON.stringify(change.value)}`;
    }

    case "removed": {
      return `- ${change.path}: ${JSON.stringify(change.value)}`;
    }

    case "changed": {
      return `~ ${change.path}: ${JSON.stringify(change.from)} → ${JSON.stringify(change.to)}`;
    }
  }
};

const formatSummary = (changes: readonly Change[]): string => {
  const count = (kind: Change["kind"]) => changes.filter((change) => change.kind === kind).length;
  return `${count("added")} added, ${count("removed")} removed, ${count("changed")} changed`;
};

/** The tracker data at `ref`, read through Git so the working tree stays untouched. */
const readAtRef = (root: string, ref: string): Json => {
  const text = execFileSync("git", ["show", `${ref}:${TRACKER_DATA_PATH}`], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 268_435_456,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return parseJson(text, TRACKER_DATA_PATH, json);
};

/** The report lines for the working copy's tracker data against `baseRef`. */
const runDataDiff = (root: string, baseRef: string): string[] => {
  const base = readAtRef(root, baseRef);
  const working = parseJson(
    readFileSync(join(root, TRACKER_DATA_PATH), "utf8"),
    TRACKER_DATA_PATH,
    json,
  );
  const changes = diffJson(base, working);
  if (changes.length === 0) {
    return [`No tracker data changes from ${baseRef}.`];
  }
  return [
    `Tracker data changes from ${baseRef} to the working copy:`,
    ...changes.map((change) => formatChange(change)),
    formatSummary(changes),
  ];
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  if (args.length > 1 || args[0]?.startsWith("-")) {
    console.error("Usage: pnpm run data:diff [base-ref]");
    process.exitCode = 1;
  } else {
    try {
      const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
        encoding: "utf8",
      }).trim();
      console.log(runDataDiff(root, args[0] ?? "origin/main").join("\n"));
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}

export { diffJson, formatChange, formatSummary, readAtRef, runDataDiff, TRACKER_DATA_PATH };
export type { Change, Json };
