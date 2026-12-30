import { SvelteSet } from "svelte/reactivity";

import { trackerData, trackerIndex } from "#lib/data/index.js";
import { applyEngagementCascade } from "#lib/engine/household-merge.js";
import { trackedPerkIds } from "#lib/engine/perk-ids.js";
import type { ProgressListField } from "#lib/engine/progress-fields.js";
import { PROGRESS_FIELD_SPECS, PROGRESS_LIST_FIELDS } from "#lib/engine/progress-fields.js";
import {
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  clampMineFloor,
  clampRenownLevel,
} from "#lib/engine/progress.js";
import type { ProgressHistory, ResolutionRecord } from "#lib/engine/provenance.js";
import { editPlaytime, factKey } from "#lib/engine/provenance.js";
import type {
  AnimalVariantId,
  CosmeticId,
  ItemId,
  VillagerId,
  VillagerRelationship,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries, recordFromKeys, recordKeys } from "#lib/utils/record.js";

import type { AdoptedProgress, RetainedProgress } from "./loaded-progress.js";
import type { ValidatedBlob } from "./schemas.js";
import type { KnownIds } from "./split-known-ids.js";
import {
  hasKnownId,
  splitAnimalIds,
  splitIds,
  splitLevels,
  splitRecord,
} from "./split-known-ids.js";

const QUEST_IDS = new Set(
  Object.values(trackerData.quests).flatMap((quests) => Object.keys(quests)),
);

const MUSEUM_ITEM_IDS = new Set(
  Object.values(trackerData.museum).flatMap((wing) =>
    Object.values(wing.sets).flatMap((set) => set.items),
  ),
);

const PERK_IDS = new Set<string>(trackedPerkIds(trackerData));

/** The almanac entry that lists an item, looked up by any string storage holds. */
const CANONICAL_ALMANAC_IDS: ReadonlyMap<string, ItemId> = trackerIndex.memberToCanonicalAlmanacId;

const LIST_KNOWN_IDS: Record<Exclude<ProgressListField, "almanac">, KnownIds> = {
  almanacRecipes: trackerData.recipes,
  cosmetics: trackerData.cosmetics,
  mountAppearances: trackerData.mount.appearances,
  museum: MUSEUM_ITEM_IDS,
  petCosmetics: trackerData.pets.cosmetics,
  petSkins: trackerData.pets.skins,
  spells: trackerData.mines.spells,
  unlockedPerks: PERK_IDS,
};

type StoredProgress = ValidatedBlob["progress"];

/** Splits every ID list into the IDs this build knows & the ones it only keeps. */
const splitLists = (stored: StoredProgress) => {
  const unknown: Mutable<RetainedProgress["lists"]> = {};
  const known = recordFromKeys(PROGRESS_LIST_FIELDS, (field) => {
    const isKnown =
      field === "almanac"
        ? (id: string) => CANONICAL_ALMANAC_IDS.has(id)
        : (id: string) => hasKnownId(LIST_KNOWN_IDS[field], id);
    const split = splitIds(stored[field] ?? [], isKnown);
    if (split.unknown.length > 0) {
      unknown[field] = split.unknown;
    }
    return split.known;
  });
  return { known, unknown };
};

/** A historical almanac ID that belongs to a merged entry is stored under its canonical ID. */
const canonicalAlmanac = (ids: Iterable<string>): SvelteSet<ItemId> => {
  const almanac = new SvelteSet<ItemId>();
  for (const id of ids) {
    const canonical = CANONICAL_ALMANAC_IDS.get(id);
    if (canonical !== undefined) {
      almanac.add(canonical);
    }
  }
  return almanac;
};

const splitQuestStates = (stored: StoredProgress) =>
  splitRecord(
    stored.questStates ?? {},
    QUEST_IDS,
    (state) => state !== PROGRESS_FIELD_SPECS.questStates.default,
  );

const splitRelationships = (stored: StoredProgress) =>
  splitRecord(
    stored.villagerRelationships ?? {},
    trackerData.villagers,
    (relationship) => relationship !== PROGRESS_FIELD_SPECS.villagerRelationships.default,
  );

/** Splits each stored record into what this build knows & what it only keeps. */
const splitStoredProgress = (stored: StoredProgress) => {
  const lists = splitLists(stored);
  const animals = splitAnimalIds<AnimalVariantId>(
    stored.animals,
    (animalId) => new Set(trackerData.animals[animalId].variantTiers.flatMap(recordKeys)),
  );
  const animalCosmetics = splitAnimalIds<CosmeticId>(
    stored.animalCosmetics,
    (animalId) => trackerData.animals[animalId].cosmetics,
  );
  const heartLevels = splitLevels(stored.heartLevels, trackerData.villagers, MAX_HEART_LEVEL);
  const skillLevels = splitLevels(stored.skillLevels, trackerData.skills, MAX_SKILL_LEVEL);
  const questStates = splitQuestStates(stored);
  const relationships = splitRelationships(stored);
  const retained: Mutable<RetainedProgress> = {
    animalCosmetics: animalCosmetics.unknown,
    animals: animals.unknown,
    heartLevels: heartLevels.unknown,
    lists: lists.unknown,
    questStates: questStates.unknown,
    skillLevels: skillLevels.unknown,
    villagerRelationships: relationships.unknown,
  };
  return {
    known: {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- splitIds kept only the IDs this build knows for each field
      ...(lists.known as Pick<Mutable<ProgressState>, ProgressListField>),
      almanac: canonicalAlmanac(lists.known.almanac),
      animalCosmetics: animalCosmetics.known,
      animals: animals.known,
      heartLevels: heartLevels.known,
      questStates: questStates.known,
      skillLevels: skillLevels.known,
      villagerRelationships: relationships.known as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    },
    retained,
  };
};

const storedHistory = (stored: StoredProgress): Mutable<ProgressHistory> => {
  const history: Mutable<ProgressHistory> = {
    provenance: withCanonicalAlmanacKeys(stored.provenance ?? {}),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parsed from JSON, so every saveValue is a JsonValue
    resolutions: withCanonicalAlmanacKeys((stored.resolutions ?? {}) as ResolutionRecord),
  };
  if (stored.lastSavePlaytime !== undefined) {
    history.lastSavePlaytime = stored.lastSavePlaytime;
  }
  if (stored.lastSaveUnordered) {
    history.lastSaveUnordered = true;
  }
  return history;
};

/** Applies the engagement cascade. A relationship it changes is recorded as inferred. */
const cascadeRelationships = (
  relationships: Mutable<ProgressState["villagerRelationships"]>,
  breakUpsDisabled: boolean,
  history: Mutable<ProgressHistory>,
): void => {
  const beforeCascade = { ...relationships };
  applyEngagementCascade(relationships, breakUpsDisabled);
  const changed = recordEntries(relationships).filter(
    ([id, relationship]) => beforeCascade[id] !== relationship,
  );
  const playtime = editPlaytime(history);
  for (const [id] of changed) {
    history.provenance[factKey("villagerRelationships", id)] =
      playtime === undefined ? { source: "inferred" } : { playtime, source: "inferred" };
  }
};

const normalizeBlob = ({
  lastImport,
  local,
  progress: stored,
  worldState,
}: ValidatedBlob): AdoptedProgress => {
  const { known, retained } = splitStoredProgress(stored);
  const history = storedHistory(stored);
  const breakUpsDisabled = stored.breakUpsDisabled ?? false;
  cascadeRelationships(known.villagerRelationships, breakUpsDisabled, history);
  const progress: Mutable<ProgressState> = {
    ...known,
    breakUpsDisabled,
    childChoice: stored.childChoice ?? PROGRESS_FIELD_SPECS.childChoice.default,
    hasUpperFloor: stored.hasUpperFloor ?? false,
    mineFloor: clampMineFloor(stored.mineFloor),
    reachedSeason: stored.reachedSeason ?? PROGRESS_FIELD_SPECS.reachedSeason.default,
    renown: clampRenownLevel(stored.renown),
  };
  backfillAnimalMaps(progress);
  return {
    history,
    lastImport,
    local: local ?? {},
    progress,
    retained,
    worldState: { ...worldState },
  };
};

const canonicalKey = (key: string): string => {
  const id = key.startsWith("almanac/") ? key.slice("almanac/".length) : undefined;
  const canonical = id === undefined ? undefined : CANONICAL_ALMANAC_IDS.get(id);
  return canonical === undefined ? key : factKey("almanac", canonical);
};

/**
 * Rekeys history for a historical almanac ID under its canonical entry, as hydration stores the
 * fact itself, since a later build may merge an ID with no storage migration. When several land on
 * one key, an entry already under the canonical key wins, then the first member in key order.
 */
const withCanonicalAlmanacKeys = <Value>(
  record: Readonly<Record<string, Value>>,
): Record<string, Value> => {
  const sorted = Object.entries(record).toSorted(([left], [right]) =>
    left.localeCompare(right, "en"),
  );
  const rekeyed = Object.fromEntries(sorted.filter(([key]) => canonicalKey(key) === key));
  for (const [key, value] of sorted) {
    const canonical = canonicalKey(key);
    if (!Object.hasOwn(rekeyed, canonical)) {
      rekeyed[canonical] = value;
    }
  }
  return rekeyed;
};

/**
 * Ensures every animal in trackerData has an entry in both the animals and animalCosmetics
 * records. Deserialized or merged state may predate newly added animals; this backfills empty sets
 * so downstream code can access maps without guarding missing keys.
 */
const backfillAnimalMaps = (progress: Mutable<ProgressState>): void => {
  for (const animalId of recordKeys(trackerData.animals)) {
    progress.animals[animalId] ??= new SvelteSet<AnimalVariantId>();
    progress.animalCosmetics[animalId] ??= new SvelteSet<CosmeticId>();
  }
};

export { backfillAnimalMaps, normalizeBlob };
