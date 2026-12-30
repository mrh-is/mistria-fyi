import { SvelteSet } from "svelte/reactivity";

import { trackerData } from "#lib/data/index.js";
import { clampLevel } from "#lib/engine/progress.js";
import type { AnimalId } from "#lib/types/tracker-data.js";
import { hasKey, recordEntries } from "#lib/utils/record.js";

type KnownIds = object | ReadonlySet<string>;

const hasKnownId = (knownIds: KnownIds, id: string): boolean =>
  knownIds instanceof Set ? knownIds.has(id) : Object.hasOwn(knownIds, id);

/** Splits `ids` into a reactive set of known IDs & a list of the unknown ones. */
const splitIds = <Id extends string>(
  ids: readonly string[],
  isKnown: (id: string) => boolean,
): { known: Set<Id>; unknown: string[] } => {
  const known = new SvelteSet<Id>();
  const unknown: string[] = [];
  for (const id of ids) {
    if (isKnown(id)) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- isKnown has just found the ID in this build's data for the field
      known.add(id as Id);
    } else {
      unknown.push(id);
    }
  }
  return { known, unknown };
};

/** Splits a record by key, keeping only entries `keep` accepts on either side. */
const splitRecord = <Value>(
  record: Readonly<Partial<Record<string, Value>>>,
  knownIds: KnownIds,
  keep: (value: Value) => boolean,
): { known: Record<string, Value>; unknown: Record<string, Value> } => {
  const known: Record<string, Value> = {};
  const unknown: Record<string, Value> = {};
  const splitEntry = (id: string, value: Exclude<Value, undefined>): void => {
    if (!keep(value)) {
      return;
    }
    if (hasKnownId(knownIds, id)) {
      known[id] = value;
    } else {
      unknown[id] = value;
    }
  };
  for (const [id, value] of recordEntries(record)) {
    splitEntry(id, value);
  }
  return { known, unknown };
};

/**
 * Splits levels by ID, clamping known levels to this build's domain. An unknown ID's level is kept
 * as stored, since the build that knows the ID may allow a higher maximum.
 */
const splitLevels = (
  record: Readonly<Partial<Record<string, number>>> | undefined,
  knownIds: KnownIds,
  max: number,
): { known: Record<string, number>; unknown: Record<string, number> } => {
  const { known, unknown } = splitRecord(record ?? {}, knownIds, (level) => level > 0);
  const clamped = Object.fromEntries(
    Object.entries(known).map(([id, level]) => [id, clampLevel(level, max)]),
  );
  return { known: filterPositive(clamped), unknown };
};

const filterPositive = (record: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(Object.entries(record).filter(([, level]) => level > 0));

const splitAnimalIds = <Id extends string>(
  record: Readonly<Record<string, readonly string[]>>,
  knownIdsFor: (animalId: AnimalId) => KnownIds,
): { known: Partial<Record<AnimalId, Set<Id>>>; unknown: Record<string, string[]> } => {
  const known: Partial<Record<AnimalId, Set<Id>>> = {};
  const unknown: Record<string, string[]> = {};
  const splitAnimal = (animalId: string, ids: readonly string[]): void => {
    if (!hasKey(trackerData.animals, animalId)) {
      unknown[animalId] = [...ids];
      return;
    }
    const knownIds = knownIdsFor(animalId);
    const split = splitIds<Id>(ids, (id) => hasKnownId(knownIds, id));
    known[animalId] = split.known;
    if (split.unknown.length > 0) {
      unknown[animalId] = split.unknown;
    }
  };
  for (const [animalId, ids] of Object.entries(record)) {
    splitAnimal(animalId, ids);
  }
  return { known, unknown };
};

export { hasKnownId, splitAnimalIds, splitIds, splitLevels, splitRecord };
export type { KnownIds };
