import { trackerData, trackerIndex } from "#lib/data/index.js";
import { SEASON_ORDER, seasonFromOrdinal } from "#lib/engine/domain-primitives.js";
import { DAYS_PER_SEASON, GAME_DAY, gameDateAt } from "#lib/engine/game-calendar.js";
import type { GameDate } from "#lib/engine/game-calendar.js";
import {
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  getMaxMineFloor,
  getMaxRenownLevel,
  normalizeLevel,
} from "#lib/engine/progress.js";
import type { LevelIssue } from "#lib/engine/progress.js";
import { availableDefaultRecipeIds } from "#lib/engine/quest-rewards.js";
import { getSpouseId } from "#lib/engine/relationships.js";
import { isWeatherInSeason } from "#lib/engine/world-state.js";
import type { SaveDay } from "#lib/engine/world-state.js";
import { WEATHERS } from "#lib/types/tracker-data.js";
import type {
  AnimalVariantId,
  CosmeticId,
  ItemId,
  MountAppearanceId,
  PerkId,
  PetCosmeticSetId,
  PetSkinId,
  QuestId,
  RecipeId,
  Season,
  SpellId,
  TrackerData,
  VillagerId,
  VillagerRelationship,
  Weather,
} from "#lib/types/tracker-data.js";
import type {
  ChildChoice,
  MergeResult,
  ProgressState,
  QuestState,
} from "#lib/types/user-progress.js";
import { getOrCreate, hasKey, recordEntries, recordKeys, recordValues } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import type { DiagnosticIdSource } from "./diagnostic-id-sources.js";
import { trackedPerkIds } from "./perk-ids.js";
import { isSaveSection } from "./save-bundle.js";
import type { SaveBundle, SaveSection, SaveSectionName } from "./save-bundle.js";
import { isKnownItemId } from "./untracked-save-ids.js";

/** `obj_horse_statue.gml` plays this scene as it grants the Mistmare, its default appearance. */
const MISTMARE_REVEAL_CUTSCENE = "reveal_mistmare";
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own ID, which import-save.test.ts expects in the imported appearances
const MISTMARE_APPEARANCE = "mistmare" as MountAppearanceId;

/** The almanac entry that lists an item, looked up by any string a save holds. */
const CANONICAL_ALMANAC_IDS: ReadonlyMap<string, ItemId> = trackerIndex.memberToCanonicalAlmanacId;

const isMountAppearance = (id: string): id is MountAppearanceId =>
  Object.hasOwn(trackerData.mount.appearances, id);

/** Each `{villager}_is_{suffix}` status flag & its relationship, the spouse first. */
const RELATIONSHIP_FACTS: readonly (readonly [string, VillagerRelationship])[] = [
  ["spouse", "married"],
  ["fiance", "proposed"],
  ["dating", "romantic"],
  ["best_friend", "platonic"],
];

// ─── Import result ──────────────────────────────────────────────────

/** What a native save import changed, skipped as a conflict, or warned about. */
interface SaveImportReport extends MergeResult {
  warnings: SaveImportWarning[];
}

/**
 * A problem with part of a save that the import skipped, localized by the UI. `path` names the
 * save field (e.g. `player.cosmetic_unlocks`) and `file` a save section or file name; both are
 * save-format identifiers, not UI text.
 *
 * - `unknown-id`: an ID neither the tracker nor its list of untracked game IDs recognizes.
 * - `not-a-list` / `not-an-object`: a field of the wrong shape.
 * - `unreadable-entries`: list entries of the wrong shape.
 * - `level`: a numeric fact out of its domain; see {@link normalizeLevel}.
 * - `unrecognized-player`: a player section with no recognized progress fields.
 */
type SaveImportWarning =
  | { code: "level"; issue: LevelIssue; key: string; max: number; value: string }
  | { code: "not-a-list"; path: string }
  | { code: "not-an-object"; path: string }
  | { code: "unknown-id"; id: string; path: DiagnosticIdSource }
  | { code: "unreadable-entries"; count: number; path: string }
  | { code: "unrecognized-player"; file: string };

// ─── Extraction contract ────────────────────────────────────────────

/**
 * Whether a field's value is the save's whole record of that fact (`complete`), or only what could
 * be read (`unknown`). Only a complete field can say something is *not* done; an unknown one can
 * only add progress.
 */
type FieldCompleteness = "complete" | "unknown";

/**
 * Why a field is `unknown`, or what extraction adjusted. Every diagnostic makes its field
 * `unknown` except a `level` clamped from above its maximum, whose value is still known to be at
 * least the maximum.
 *
 * - `absent`: the field, its key, or its whole section isn't in the save.
 * - `invalid-value`: a scalar of the wrong type or domain that the import reads without a
 *   user-facing warning (renown, the upper floor, the calendar date, & identity facts).
 * - Every {@link SaveImportWarning} code, which the import also shows the player.
 */
type SaveDiagnostic =
  | { code: "absent"; path: string }
  | { code: "invalid-value"; path: string }
  | SaveImportWarning;

/** One fact extracted from a save. */
interface ExtractedField<Value> {
  completeness: FieldCompleteness;
  /** The diagnostics that concern this field, in extraction order. */
  diagnostics: SaveDiagnostic[];
  /** Game IDs the save lists that the tracker deliberately doesn't track; never a problem. */
  untracked: string[];
  /** What the save records, or `undefined` when nothing could be read: never an invented empty. */
  value: undefined | Value;
}

/** The progress facts a save holds. */
type ExtractedProgressKey = keyof ProgressState;
type SaveFields = { [Key in ExtractedProgressKey]: ExtractedField<ProgressState[Key]> };

/** A game version as `info` records it (`{ major, minor, patch, pre }`). */
interface GameVersion {
  major: number;
  minor: number;
  patch: number;
  pre: null | string;
}

/** Facts that identify a save across imports, from its `info` & `header` sections. */
interface SaveIdentity {
  /** `info.creation_version`: the game version that created the save, fixed for its lifetime. */
  creationVersion: ExtractedField<GameVersion>;
  /** `header.playtime`, in seconds; it only grows as the save is played. */
  playtime: ExtractedField<number>;
}

/** The in-game day the save was made on, from `gamedata.date` & `gamedata.weather`. */
interface SaveDayFields {
  day?: number;
  season: ExtractedField<Season>;
  weather: ExtractedField<Weather>;
}

interface SaveExtraction {
  day: SaveDayFields;
  /** Every diagnostic in extraction order, including section-level ones no field owns. */
  diagnostics: SaveDiagnostic[];
  fields: SaveFields;
  identity: SaveIdentity;
}

type FieldKey = ExtractedProgressKey | keyof SaveDayFields | keyof SaveIdentity;

/**
 * Fields whose readable source can still leave the choice unknown:
 *
 * - **Child choice:** only wanting children leaves evidence (a child, a pending child or visit, or the
 *   spouse's pregnancy quest); choosing none looks the same as not choosing yet. A positive
 *   choice is definitive; the undeclared value remains partial.
 */
const PARTIAL_FIELDS: ReadonlySet<FieldKey> = new Set<FieldKey>(["childChoice"]);

const makesUnknown = (diagnostic: SaveDiagnostic): boolean =>
  !(diagnostic.code === "level" && diagnostic.issue === "above-max");

/** Whether a diagnostic is one the import shows the player. */
const isSaveImportWarning = (diagnostic: SaveDiagnostic): diagnostic is SaveImportWarning =>
  diagnostic.code !== "absent" && diagnostic.code !== "invalid-value";

interface FieldRecord {
  diagnostics: SaveDiagnostic[];
  untracked: string[];
}

const createCollector = () => {
  const diagnostics: SaveDiagnostic[] = [];
  const records: Partial<Record<FieldKey, FieldRecord>> = {};
  const recordFor = (field: FieldKey) =>
    getOrCreate(records, field, (): FieldRecord => ({ diagnostics: [], untracked: [] }));

  return {
    diagnostics,
    finish<Value>(field: FieldKey, value: undefined | Value): ExtractedField<Value> {
      const { diagnostics: fieldDiagnostics, untracked } = recordFor(field);
      const complete =
        value !== undefined &&
        (!PARTIAL_FIELDS.has(field) || (field === "childChoice" && value === "yes")) &&
        !fieldDiagnostics.some((diagnostic) => makesUnknown(diagnostic));
      return {
        completeness: complete ? "complete" : "unknown",
        diagnostics: fieldDiagnostics,
        untracked,
        value,
      };
    },
    /** Records a diagnostic once, against every field it concerns. */
    report(diagnostic: SaveDiagnostic, fields: readonly FieldKey[]): void {
      diagnostics.push(diagnostic);
      for (const field of fields) {
        recordFor(field).diagnostics.push(diagnostic);
      }
    },
    untracked(id: string, fields: readonly FieldKey[]): void {
      for (const field of fields) {
        recordFor(field).untracked.push(id);
      }
    },
  };
};

type Collector = ReturnType<typeof createCollector>;

/** Typed access to one save section; see createSectionReader. */
interface SectionReader {
  /** An object field, or `undefined` when absent or malformed. */
  record: (key: string, fields: readonly FieldKey[]) => SaveSection | undefined;
  /** A list of strings, or `undefined` when absent or not a list; other entries are dropped. */
  stringList: (key: string, fields: readonly FieldKey[]) => string[] | undefined;
  /** An object of string lists, e.g. unlocks keyed by animal; malformed lists are left out. */
  stringListRecord: (
    key: string,
    fields: readonly FieldKey[],
  ) => Record<string, string[]> | undefined;
  /** A raw field for callers that normalize it themselves. */
  value: (key: string) => unknown;
}

// ─── Extraction ─────────────────────────────────────────────────────

/**
 * Maps a save bundle to the progress it records & its `playtime` (when readable), plus warnings for
 * the parts it skipped. What the import changes is counted later, by the store's merge, which stays
 * additive: an `unknown` field still adds what could be read.
 */
const extractSaveProgress = (
  bundle: SaveBundle,
): {
  completed: Partial<ProgressState>;
  day: SaveDay;
  playtime: number | undefined;
  warnings: SaveImportWarning[];
} => progressOfExtraction(extractSave(bundle));

/** What {@link extractSaveProgress} returns, for a save that's already extracted. */
const progressOfExtraction = (
  extraction: SaveExtraction,
): {
  completed: Partial<ProgressState>;
  day: SaveDay;
  playtime: number | undefined;
  warnings: SaveImportWarning[];
} => {
  const completed: Partial<Record<ExtractedProgressKey, unknown>> = {};
  for (const [key, field] of recordEntries(extraction.fields)) {
    if (field.value !== undefined) {
      completed[key] = field.value;
    }
  }
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each field's extracted value has that ProgressState field's type; see SaveFields
    completed: completed as Partial<ProgressState>,
    day: {
      ...(extraction.day.day === undefined ? {} : { day: extraction.day.day }),
      season: extraction.day.season.value,
      weather: extraction.day.weather.value,
    },
    playtime: extraction.identity.playtime.value,
    warnings: extraction.diagnostics.filter(isSaveImportWarning),
  };
};

/**
 * Reads every fact a save bundle holds, field by field: its value, whether the save records it
 * completely, & what got in the way. An absent or malformed field is `unknown` with no value,
 * never empty or zero. An ID the game defines but the tracker doesn't track is listed as
 * `untracked`; any other unrecognized ID or unreadable entry makes its field `unknown`.
 */
const extractSave = (bundle: SaveBundle): SaveExtraction => {
  const collector = createCollector();
  const playerSection = readPlayerSection(bundle.player, collector);
  const player = createSectionReader("player", playerSection, collector);
  const gamedata = createSectionReader("gamedata", bundle.gamedata, collector);
  const quests = createSectionReader("quests", bundle.quests, collector);
  const collections = readCollections(player, gamedata, collector);
  const world = readWorldProgress({ gamedata, player, quests }, collections.facts, collector);
  creditQuestRecipes(collections.values.almanacRecipes, world.foundQuests);
  const household = readHousehold(
    player,
    {
      facts: collections.facts,
      foundQuests: world.foundQuests,
      hasPlayerSection: Boolean(playerSection),
    },
    collector,
  );
  return finishSaveExtraction(
    bundle,
    { collections: collections.values, household, world },
    collector,
  );
};

const finishSaveExtraction = (
  bundle: SaveBundle,
  {
    collections,
    world,
    household,
  }: {
    collections: ReturnType<typeof readCollections>["values"];
    household: ReturnType<typeof readHousehold>;
    world: ReturnType<typeof readWorldProgress>;
  },
  collector: Collector,
): SaveExtraction => {
  const { creationVersion, playtime } = readIdentity(bundle, collector);
  const fields = finishSaveFields({ ...collections, ...world.values, ...household }, collector);
  const { today, weather } = world;
  return {
    day: {
      ...(today === undefined ? {} : { day: today.day }),
      season: collector.finish("season", today?.season),
      weather: collector.finish("weather", weather),
    },
    diagnostics: collector.diagnostics,
    fields,
    identity: {
      creationVersion: collector.finish("creationVersion", creationVersion),
      playtime: collector.finish("playtime", playtime),
    },
  };
};

const readPlayerSection = (section: SaveSection | undefined, collector: Collector) => {
  if (section && !isPlayerSaveSection(section)) {
    collector.report({ code: "unrecognized-player", file: "player" }, []);
    return;
  }
  return section;
};

const addAlmanacItem = (id: string, almanac: Set<ItemId>, collector: Collector) => {
  const canonical = CANONICAL_ALMANAC_IDS.get(id);
  if (canonical !== undefined) {
    almanac.add(canonical);
  } else if (isKnownItemId(id)) {
    collector.untracked(id, ["almanac"]);
  } else {
    collector.report({ code: "unknown-id", id, path: "player.items_acquired" }, [
      "almanac",
      "almanacRecipes",
    ]);
  }
};

const readAlmanac = (itemsAcquired: string[] | undefined, collector: Collector) => {
  if (!itemsAcquired) {
    return;
  }
  const almanac = new Set<ItemId>();
  for (const id of itemsAcquired) {
    addAlmanacItem(id, almanac, collector);
  }
  return almanac;
};

const addItemRecipeUnlock = (id: ItemId, recipes: Set<RecipeId>, collector: Collector) => {
  const recipeId = trackerData.items[id].sources.find(
    (source) => source.type === "recipe",
  )?.recipeId;
  if (recipeId === undefined) {
    collector.untracked(id, ["almanacRecipes"]);
  } else {
    recipes.add(recipeId);
  }
};

const addRecipeUnlock = (id: string, recipes: Set<RecipeId>, collector: Collector) => {
  if (hasKey(trackerData.recipes, id)) {
    recipes.add(id);
  } else if (hasKey(trackerData.items, id)) {
    addItemRecipeUnlock(id, recipes, collector);
  } else if (isKnownItemId(id)) {
    collector.untracked(id, ["almanacRecipes"]);
  } else {
    collector.report({ code: "unknown-id", id, path: "player.recipe_unlocks" }, ["almanacRecipes"]);
  }
};

const readRecipeUnlocks = (
  player: SectionReader,
  itemsAcquired: string[] | undefined,
  collector: Collector,
) => {
  const almanacRecipes = new Set<RecipeId>();
  for (const id of player.stringList("recipe_unlocks", ["almanacRecipes"]) ?? []) {
    addRecipeUnlock(id, almanacRecipes, collector);
  }

  // Fixed scrolls can grant recipes absent from recipe_unlocks (notably the Engagement Ring).
  // Their pipeline mapping follows set_unlock tags; generic scrolls have a runtime target instead.
  const knownItemIds = (itemsAcquired ?? []).filter((id) => hasKey(trackerData.items, id));
  for (const id of knownItemIds) {
    for (const recipeId of trackerData.items[id].recipeUnlocks ?? []) {
      almanacRecipes.add(recipeId);
    }
  }
  return almanacRecipes;
};

const readAlmanacProgress = (player: SectionReader, collector: Collector) => {
  // ── Almanac: items_acquired only, as the game's almanac counts it ──
  // items_sold holds a zero for every item, and recipes_created can name items never acquired.
  const itemsAcquired = player.stringList("items_acquired", ["almanac", "almanacRecipes"]);
  const almanac = readAlmanac(itemsAcquired, collector);
  const almanacRecipes = readRecipeUnlocks(player, itemsAcquired, collector);
  return { almanac, almanacRecipes };
};

const readCosmetics = (player: SectionReader, collector: Collector) => {
  // ── Cosmetics ──
  // Starting cosmetics can be missing from cosmetic_unlocks, so every cosmetic with a default
  // source is credited, like default recipes. Defaults alone never make the field complete: an
  // absent or malformed list still leaves it `unknown`.
  const cosmetics = new Set<CosmeticId>([
    ...recordKeys(trackerData.cosmetics).filter((id) =>
      trackerData.cosmetics[id].sources.some((source) => source.type === "default"),
    ),
    ...(knownIdSet<CosmeticId>(
      player.stringList("cosmetic_unlocks", ["cosmetics"]),
      {
        field: "cosmetics",
        isTracked: (id) => hasKey(trackerData.cosmetics, id),
        path: "player.cosmetic_unlocks",
      },
      collector,
    ) ?? []),
  ]);
  return cosmetics;
};

const readWorldFacts = (gamedata: SectionReader) =>
  gamedata.record("t2_world_facts", [
    "heartLevels",
    "renown",
    "questStates",
    "skillLevels",
    "villagerRelationships",
    "mountAppearances",
  ]);

const readMistmare = (
  gamedata: SectionReader,
  facts: SaveSection | undefined,
  collector: Collector,
) => {
  // The game files the mount's appearances under the horse's variant unlocks, beside the breeds.
  // Unlike absence from an uncatalogued scene list, the explicit 0/1 fact establishes a removal.
  const revealed = readScalar(
    facts?.cutscene_seen_reveal_mistmare,
    {
      field: "mountAppearances",
      isValid: (value): value is boolean | number =>
        value === true || value === false || value === 0 || value === 1,
      path: "gamedata.t2_world_facts.cutscene_seen_reveal_mistmare",
    },
    collector,
  );
  const sceneHistory =
    revealed === undefined ? gamedata.stringList("scene_history", ["mountAppearances"]) : undefined;
  const mountAppearances = new Set<MountAppearanceId>();
  if (
    revealed === true ||
    revealed === 1 ||
    sceneHistory?.includes(MISTMARE_REVEAL_CUTSCENE) === true
  ) {
    mountAppearances.add(MISTMARE_APPEARANCE);
  }
  return { mountAppearances, revealed, sceneHistory };
};

const variantFields = ["animals", "mountAppearances"] as const;

const addAnimalVariant = (variant: string, target: AnimalVariantTarget, collector: Collector) => {
  const { matched, mountAppearances, path, validVariants } = target;
  if (hasMember(validVariants, variant)) {
    matched.add(variant);
  } else if (isMountAppearance(variant)) {
    mountAppearances.add(variant);
  } else {
    collector.report({ code: "unknown-id", id: variant, path }, variantFields);
  }
};

interface AnimalVariantTarget {
  matched: Set<AnimalVariantId>;
  mountAppearances: Set<MountAppearanceId>;
  path: DiagnosticIdSource;
  validVariants: Set<AnimalVariantId>;
}

const readAnimalVariants = (
  animalId: keyof TrackerData["animals"],
  inputs: {
    byAnimal: Record<string, string[]> | undefined;
    mountAppearances: Set<MountAppearanceId>;
  },
  collector: Collector,
) => {
  const { byAnimal, mountAppearances } = inputs;
  const animal = trackerData.animals[animalId];
  const path = `player.animal_variant_unlocks.${animalId}` as const;
  const validVariants = new Set(animal.variantTiers.flatMap((tier) => recordKeys(tier)));
  const matched = new Set<AnimalVariantId>(
    animal.variantTiers.flatMap((tier) =>
      recordKeys(tier).filter((id) => tier[id].source.type === "default"),
    ),
  );
  if (byAnimal && !Object.hasOwn(byAnimal, animalId)) {
    collector.report({ code: "absent", path }, variantFields);
  }
  for (const variant of byAnimal?.[animalId] ?? []) {
    addAnimalVariant(variant, { matched, mountAppearances, path, validVariants }, collector);
  }
  return matched;
};

const readAnimals = (
  player: SectionReader,
  mountAppearances: Set<MountAppearanceId>,
  collector: Collector,
) => {
  // ── Animal variants ──
  // Mount appearances share these lists (the horse's, in practice), so anything that leaves a list
  // unread (an absent list, an unrecognized animal key, or an unrecognized ID) concerns both fields.
  // NewGame seeds each animal's default variants even before the player owns one of that breed, so
  // they're credited whether or not the save's lists are readable. They never make the field
  // complete on their own: an unread list still leaves it `unknown`.
  const byAnimal = player.stringListRecord("animal_variant_unlocks", variantFields);
  const animals: ProgressState["animals"] = {};
  for (const animalId of recordKeys(trackerData.animals)) {
    animals[animalId] = readAnimalVariants(animalId, { byAnimal, mountAppearances }, collector);
  }
  if (byAnimal) {
    reportUnknownAnimals(
      byAnimal,
      { fields: variantFields, path: "player.animal_variant_unlocks" },
      collector,
    );
  }
  return { animals, byAnimal };
};

const readAnimalCosmetics = (player: SectionReader, collector: Collector) => {
  const byAnimal = player.stringListRecord("animal_cosmetic_unlocks", ["animalCosmetics"]);
  if (!byAnimal) {
    return;
  }
  const animalCosmetics: ProgressState["animalCosmetics"] = {};
  for (const [animalId, animal] of recordEntries(trackerData.animals)) {
    animalCosmetics[animalId] = readCosmeticsForAnimal({ animal, animalId, byAnimal }, collector);
  }
  reportUnknownAnimals(
    byAnimal,
    { fields: ["animalCosmetics"], path: "player.animal_cosmetic_unlocks" },
    collector,
  );
  return animalCosmetics;
};

const readCosmeticsForAnimal = (
  {
    animal,
    animalId,
    byAnimal,
  }: {
    animal: TrackerData["animals"][keyof TrackerData["animals"]];
    animalId: keyof TrackerData["animals"];
    byAnimal: Record<string, string[]>;
  },
  collector: Collector,
): Set<CosmeticId> => {
  const path = `player.animal_cosmetic_unlocks.${animalId}` as const;
  if (!Object.hasOwn(byAnimal, animalId)) {
    collector.report({ code: "absent", path }, ["animalCosmetics"]);
  }
  return (
    knownIdSet<CosmeticId>(
      byAnimal[animalId] ?? [],
      { field: "animalCosmetics", isTracked: (id) => hasKey(animal.cosmetics, id), path },
      collector,
    ) ?? new Set()
  );
};

const readPlayerUnlocks = (player: SectionReader, collector: Collector) => {
  // ── Pet cosmetic sets, pet skins, spells, & perks ──
  const petCosmetics = knownIdSet<PetCosmeticSetId>(
    player.stringList("pet_cosmetic_sets_unlocked", ["petCosmetics"]),
    {
      field: "petCosmetics",
      isTracked: (id) => hasKey(trackerData.pets.cosmetics, id),
      path: "player.pet_cosmetic_sets_unlocked",
    },
    collector,
  );
  const petSkins = knownIdSet<PetSkinId>(
    player.stringList("pet_skin_unlocks", ["petSkins"]),
    {
      field: "petSkins",
      isTracked: (id) => hasKey(trackerData.pets.skins, id),
      path: "player.pet_skin_unlocks",
    },
    collector,
  );
  const spells = knownIdSet<SpellId>(
    player.stringList("spells_learned", ["spells"]),
    {
      field: "spells",
      isTracked: (id) => hasKey(trackerData.mines.spells, id),
      path: "player.spells_learned",
    },
    collector,
  );
  const validPerks = new Set(trackedPerkIds(trackerData));
  const unlockedPerks = knownIdSet<PerkId>(
    player.stringList("perks", ["unlockedPerks"]),
    { field: "unlockedPerks", isTracked: (id) => hasMember(validPerks, id), path: "player.perks" },
    collector,
  );
  return { petCosmetics, petSkins, spells, unlockedPerks };
};

const readMuseum = (gamedata: SectionReader, collector: Collector) => {
  // ── Museum donations (from gamedata.json → museum_progress) ──
  const validMuseum = new Set(
    recordValues(trackerData.museum).flatMap(({ sets }) =>
      recordValues(sets).flatMap(({ items }) => items),
    ),
  );
  const museum = knownIdSet<ItemId>(
    gamedata.stringList("museum_progress", ["museum"]),
    {
      field: "museum",
      isTracked: (id) => hasMember(validMuseum, id),
      isUntracked: isKnownItemId,
      path: "gamedata.museum_progress",
    },
    collector,
  );
  return museum;
};

const extractLevel = (
  fact: { field: FieldKey; key: string; max: number; path: string; raw: unknown },
  collector: Collector,
): number | undefined => {
  // ── Numeric levels: mine floor, heart levels, skill levels, renown ──
  // Each fact is normalized into its finite domain (see normalizeLevel). Above-maximum values are
  // clamped and warned about; nonnumeric or negative values are left unknown with a warning; a
  // missing fact is unknown. Import stays additive, so a warned fact never blocks the rest of the
  // save. Renown is the exception and is never warned about (see below).
  const { path, key, raw, max, field } = fact;
  if (raw === undefined) {
    collector.report({ code: "absent", path }, [field]);
    return undefined;
  }
  const { issue, value } = normalizeLevel(raw, max);
  if (!issue) {
    return value;
  }
  // Numbers show as written (NaN, Infinity); anything else as JSON, so "12" reads as text.
  const shown = typeof raw === "number" ? String(raw) : JSON.stringify(raw);
  collector.report({ code: "level", issue, key, max, value: shown }, [field]);
  return issue === "above-max" ? value : undefined;
};

const readMineFloor = (gamedata: SectionReader, collector: Collector) => {
  // Mine floor (from gamedata.json → maximum_mines_level). The elevator adds one to this zero-based
  // index, including an untouched new game's zero. DungeonRunner only takes max(previous,
  // current_floor), so first entry still stores zero. Normalize the stored domain before adding the
  // offset; a missing or invalid index stays unknown.
  const raw = gamedata.value("maximum_mines_level");
  const mineIndex = extractLevel(
    {
      field: "mineFloor",
      key: "maximum_mines_level",
      max: getMaxMineFloor() - 1,
      path: "gamedata.maximum_mines_level",
      raw,
    },
    collector,
  );
  return mineIndex === undefined ? undefined : mineIndex + 1;
};

const readFactLevels = (
  facts: SaveSection,
  levelType: { field: FieldKey; ids: string[]; max: number; suffix: string },
  collector: Collector,
) => {
  const { ids, suffix, max, field } = levelType;
  const levels: Record<string, number> = {};
  for (const id of ids) {
    const key = `${id}${suffix}`;
    const level = extractLevel(
      { field, key, max, path: `gamedata.t2_world_facts.${key}`, raw: facts[key] },
      collector,
    );
    if (level !== undefined && level > 0) {
      levels[id] = level;
    }
  }
  return levels;
};

const readRenown = (facts: SaveSection, collector: Collector) => {
  // Renown: clamped silently above its maximum, matching backup restore. Nothing in ordinary
  // play produces an out-of-domain value, so a warning would only be noise; a value that isn't a
  // level is still recorded as a diagnostic.
  const path = "gamedata.t2_world_facts.renown";
  if (facts.renown === undefined) {
    collector.report({ code: "absent", path }, ["renown", "questStates"]);
    return;
  }
  const normalized = normalizeLevel(facts.renown, getMaxRenownLevel());
  if (normalized.issue && normalized.issue !== "above-max") {
    collector.report({ code: "invalid-value", path }, ["renown", "questStates"]);
    return;
  }
  return normalized.value;
};

const readWorldLevels = (facts: SaveSection | undefined, collector: Collector) => {
  if (!facts) {
    return { heartLevels: undefined, renown: undefined, skillLevels: undefined };
  }
  // "{villager}_heart_level" & "{skill}_level" keys
  const heartLevels = readFactLevels(
    facts,
    {
      field: "heartLevels",
      ids: recordKeys(trackerData.villagers),
      max: MAX_HEART_LEVEL,
      suffix: "_heart_level",
    },
    collector,
  );
  const skillLevels = readFactLevels(
    facts,
    {
      field: "skillLevels",
      ids: recordKeys(trackerData.skills),
      max: MAX_SKILL_LEVEL,
      suffix: "_level",
    },
    collector,
  );
  return { heartLevels, renown: readRenown(facts, collector), skillLevels };
};

const readCalendar = (gamedata: SectionReader, collector: Collector) => {
  // ── Reached season (from gamedata.json → date timestamp) ──
  const date = readScalar(
    gamedata.value("date"),
    {
      field: "reachedSeason",
      isValid: (raw): raw is number => typeof raw === "number" && Number.isFinite(raw) && raw >= 0,
      path: "gamedata.date",
    },
    collector,
  );
  const reachedSeason = date === undefined ? undefined : deriveReachedSeason(date);

  // ── Today (from gamedata.json → date & weather.forecast) ──
  const today = date === undefined ? undefined : gameDateAt(date);
  const weatherSection = gamedata.record("weather", ["weather"]);
  const weather =
    today === undefined || weatherSection === undefined
      ? undefined
      : readTodaysWeather(weatherSection.forecast, today, collector);
  return { reachedSeason, today, weather };
};

interface RankQuestProgress {
  facts: SaveSection | undefined;
  foundQuests: Record<string, QuestState>;
  renown: number | undefined;
}

const readTownRankQuest = (
  { questId, quest }: { quest: TrackerData["quests"]["story"][QuestId]; questId: QuestId },
  { facts, foundQuests, renown }: RankQuestProgress,
  collector: Collector,
) => {
  if (quest.townRankLevel === undefined) {
    return false;
  }
  const key = `quest_${questId}_complete`;
  const completedFact = facts?.[key];
  const completed =
    (renown !== undefined && renown >= quest.townRankLevel) ||
    completedFact === true ||
    completedFact === 1;
  if (completed) {
    foundQuests[questId] = "completed";
  }
  if (
    completedFact !== undefined &&
    completedFact !== true &&
    completedFact !== false &&
    completedFact !== 0 &&
    completedFact !== 1
  ) {
    collector.report({ code: "invalid-value", path: `gamedata.t2_world_facts.${key}` }, [
      "questStates",
    ]);
  }
  return completed;
};

const readRankCompletions = (progress: RankQuestProgress, collector: Collector) => {
  // Rank quests arrived after older saves had already passed their targets. Their native stage
  // thresholds recover those completions; explicit journal/fact evidence stays additive.
  let readRankCompletion = progress.renown !== undefined;
  for (const [questId, quest] of recordEntries(trackerData.quests.story)) {
    readRankCompletion =
      readTownRankQuest({ quest, questId }, progress, collector) || readRankCompletion;
  }
  return readRankCompletion;
};

const readQuestProgress = (
  quests: SectionReader,
  { facts, renown }: Pick<RankQuestProgress, "facts" | "renown">,
  collector: Collector,
) => {
  // ── Quest completion (from quests.json) ──
  // Completed quests import as "completed" and active quests as "obtained". A quest listed in
  // both keeps "completed", matching mergeFromSave's rule that a merge never lowers a quest.
  const validQuests = new Set<string>(
    Object.values(trackerData.quests).flatMap((category) => Object.keys(category)),
  );
  const foundQuests: Record<string, QuestState> = {};
  const importQuests = (
    ids: string[] | undefined,
    path: DiagnosticIdSource,
    questState: QuestState,
  ) => {
    for (const id of ids ?? []) {
      if (!validQuests.has(id)) {
        collector.report({ code: "unknown-id", id, path }, ["questStates"]);
      } else if (foundQuests[id] !== "completed") {
        foundQuests[id] = questState;
      }
    }
    return ids !== undefined;
  };
  const readCompleted = importQuests(
    quests.stringList("completed_quests", ["questStates"]),
    "quests.completed_quests",
    "completed",
  );
  const readActive = importQuests(
    readActiveQuestNames(quests.value("active_quests"), collector),
    "quests.active_quests",
    "obtained",
  );
  const readRankCompletion = readRankCompletions({ facts, foundQuests, renown }, collector);
  const questStates = readCompleted || readActive || readRankCompletion ? foundQuests : undefined;
  return { foundQuests, questStates };
};

const creditQuestRecipes = (
  almanacRecipes: Set<RecipeId>,
  foundQuests: Record<string, QuestState>,
) => {
  for (const id of availableDefaultRecipeIds((questId) => foundQuests[questId] === "completed")) {
    almanacRecipes.add(id);
  }
};

type SavedRelationships = Partial<Record<VillagerId, VillagerRelationship>>;

const readVillagerRelationship = (
  villagerId: VillagerId,
  facts: SaveSection,
  collector: Collector,
) => {
  const key = `${villagerId}_status`;
  const raw = facts[key];
  const explicit = RELATIONSHIP_FACTS.find(([suffix]) => suffix === raw);
  if (raw === null || explicit) {
    return explicit?.[1];
  }
  collector.report(
    {
      code: raw === undefined ? "absent" : "invalid-value",
      path: `gamedata.t2_world_facts.${key}`,
    },
    ["villagerRelationships"],
  );
  const status = RELATIONSHIP_FACTS.find(([suffix]) => {
    const val = facts[`${villagerId}_is_${suffix}`];
    return val === true || val === 1;
  });
  return status?.[1];
};

const creditPregnancySpouse = (
  pregnancyVillagerId: undefined | VillagerId,
  { facts, relationships }: { facts: SaveSection | undefined; relationships: SavedRelationships },
  collector: Collector,
) => {
  if (pregnancyVillagerId === undefined) {
    return;
  }
  const key = `${pregnancyVillagerId}_status`;
  const raw = facts?.[key];
  const explicit = raw === null || RELATIONSHIP_FACTS.some(([suffix]) => suffix === raw);
  if (explicit && raw !== "spouse") {
    collector.report({ code: "invalid-value", path: `gamedata.t2_world_facts.${key}` }, [
      "villagerRelationships",
    ]);
  } else if (!explicit && getSpouseId(relationships) === undefined) {
    relationships[pregnancyVillagerId] = "married";
  }
};

const readRelationships = (
  facts: SaveSection | undefined,
  pregnancyVillagerId: undefined | VillagerId,
  collector: Collector,
) => {
  if (!facts && pregnancyVillagerId === undefined) {
    return;
  }
  const relationships: SavedRelationships = {};
  if (facts) {
    readDateableRelationships(facts, relationships, collector);
  }
  creditPregnancySpouse(pregnancyVillagerId, { facts, relationships }, collector);
  return relationships;
};

const readDateableRelationships = (
  facts: SaveSection,
  relationships: SavedRelationships,
  collector: Collector,
): void => {
  for (const [villagerId, villager] of recordEntries(trackerData.villagers)) {
    if (villager.dateable === true) {
      const relationship = readVillagerRelationship(villagerId, facts, collector);
      if (relationship !== undefined) {
        relationships[villagerId] = relationship;
      }
    }
  }
};

const reportChildFacts = (
  player: SectionReader,
  validity: { children: boolean; hasPregnancyEvidence: boolean; pending: boolean },
  collector: Collector,
) => {
  for (const [key, valid] of [
    ["pending_child", validity.pending],
    ["children", validity.children],
  ] as const) {
    if (!valid && !validity.hasPregnancyEvidence) {
      collector.report(
        {
          code: player.value(key) === undefined ? "absent" : "invalid-value",
          path: `player.${key}`,
        },
        ["childChoice"],
      );
    }
  }
};

const readChildChoice = (
  player: SectionReader,
  {
    hasPlayerSection,
    hasPregnancyEvidence,
  }: { hasPlayerSection: boolean; hasPregnancyEvidence: boolean },
  collector: Collector,
): ChildChoice | undefined => {
  // Only wanting children leaves evidence; a household that chose none reads as undeclared.
  if (!hasPlayerSection && !hasPregnancyEvidence) {
    return undefined;
  }
  const children = player.value("children");
  const pending = player.value("pending_child");
  const validPending = isPendingChildReadable(pending);
  const hasChild =
    validPending ||
    (Array.isArray(children) &&
      children.some((child: unknown) => isSaveSection(child) && typeof child.name === "string"));
  const childChoice = childChoiceFromEvidence(hasChild || hasPregnancyEvidence, pending, children);
  const pendingReadable = pending === null || validPending;
  reportChildFacts(
    player,
    { children: areChildrenReadable(children), hasPregnancyEvidence, pending: pendingReadable },
    collector,
  );
  return childChoice;
};

const isPendingChildReadable = (pending: unknown): boolean =>
  isSaveSection(pending) &&
  typeof pending.due_date === "number" &&
  Number.isFinite(pending.due_date) &&
  pending.due_date >= 0 &&
  (pending.utero === "ari" || pending.utero === "spouse" || pending.utero === "stork");

const childChoiceFromEvidence = (
  hasChild: boolean,
  pending: unknown,
  children: unknown,
): ChildChoice | undefined => {
  if (hasChild) {
    return "yes";
  }
  return pending === null && Array.isArray(children) && children.length === 0
    ? "undeclared"
    : undefined;
};

const areChildrenReadable = (children: unknown): boolean =>
  Array.isArray(children) &&
  children.every((child: unknown) => isSaveSection(child) && typeof child.name === "string");

const readHousehold = (
  player: SectionReader,
  {
    facts,
    foundQuests,
    hasPlayerSection,
  }: {
    facts: SaveSection | undefined;
    foundQuests: Record<string, QuestState>;
    hasPlayerSection: boolean;
  },
  collector: Collector,
) => {
  // ── Villager relationships (from gamedata.json → t2_world_facts → {villager}_status) ──
  // Explicit statuses include null for undecided. Legacy flags still add partial evidence, with
  // a spouse beating dating. A pregnancy quest can name the spouse only without an explicit status.
  const pregnancyVillagerId = recordEntries(trackerData.pregnancyQuestByVillager).find(
    ([, questId]) => Object.hasOwn(foundQuests, questId),
  )?.[0];
  const villagerRelationships = readRelationships(facts, pregnancyVillagerId, collector);
  const breakUpsDisabled = readScalar(
    player.value("disable_break_ups"),
    {
      field: "breakUpsDisabled",
      isValid: (value): value is boolean => typeof value === "boolean",
      path: "player.disable_break_ups",
    },
    collector,
  );
  // ── Child choice (children, a pending child or stork visit, or a pregnancy quest) ──
  const pendingStorkVisit = facts?.pending_stork_visit === 1 || facts?.pending_stork_visit === true;
  const childChoice = readChildChoice(
    player,
    {
      hasPlayerSection,
      hasPregnancyEvidence: pregnancyVillagerId !== undefined || pendingStorkVisit,
    },
    collector,
  );
  return { breakUpsDisabled, childChoice, villagerRelationships };
};

const readIdentity = (bundle: SaveBundle, collector: Collector) => {
  // ── Identity (from info.json & header.json) ──
  const creationVersion = readScalar(
    bundle.info && Object.hasOwn(bundle.info, "creation_version")
      ? bundle.info.creation_version
      : undefined,
    { field: "creationVersion", isValid: isGameVersion, path: "info.creation_version" },
    collector,
  );
  const playtime = readScalar(
    bundle.header && Object.hasOwn(bundle.header, "playtime") ? bundle.header.playtime : undefined,
    {
      field: "playtime",
      isValid: (raw): raw is number => typeof raw === "number" && Number.isFinite(raw) && raw >= 0,
      path: "header.playtime",
    },
    collector,
  );
  return { creationVersion, playtime };
};

const readCollections = (player: SectionReader, gamedata: SectionReader, collector: Collector) => {
  const almanac = readAlmanacProgress(player, collector);
  const cosmetics = readCosmetics(player, collector);
  const facts = readWorldFacts(gamedata);
  const { mountAppearances, revealed, sceneHistory } = readMistmare(gamedata, facts, collector);
  const { animals, byAnimal } = readAnimals(player, mountAppearances, collector);
  const animalCosmetics = readAnimalCosmetics(player, collector);
  const unlocks = readPlayerUnlocks(player, collector);
  const museum = readMuseum(gamedata, collector);
  return {
    facts,
    values: {
      ...almanac,
      animalCosmetics,
      animals,
      cosmetics,
      mountAppearances:
        revealed !== undefined || sceneHistory || byAnimal ? mountAppearances : undefined,
      museum,
      ...unlocks,
    },
  };
};

const readWorldProgress = (
  {
    player,
    gamedata,
    quests,
  }: { gamedata: SectionReader; player: SectionReader; quests: SectionReader },
  facts: SaveSection | undefined,
  collector: Collector,
) => {
  const mineFloor = readMineFloor(gamedata, collector);
  const levels = readWorldLevels(facts, collector);
  // ── Has upper floor (from player.json → upper_floor) ──
  const hasUpperFloor = readScalar(
    player.value("upper_floor"),
    {
      field: "hasUpperFloor",
      isValid: (raw): raw is boolean => typeof raw === "boolean",
      path: "player.upper_floor",
    },
    collector,
  );
  const { reachedSeason, today, weather } = readCalendar(gamedata, collector);
  const { foundQuests, questStates } = readQuestProgress(
    quests,
    { facts, renown: levels.renown },
    collector,
  );
  return {
    foundQuests,
    today,
    values: { ...levels, hasUpperFloor, mineFloor, questStates, reachedSeason },
    weather,
  };
};

const finishSaveFields = (
  values: { [Key in ExtractedProgressKey]: ProgressState[Key] | undefined },
  collector: Collector,
): SaveFields => ({
  almanac: collector.finish("almanac", values.almanac),
  almanacRecipes: collector.finish("almanacRecipes", values.almanacRecipes),
  animalCosmetics: collector.finish("animalCosmetics", values.animalCosmetics),
  animals: collector.finish("animals", values.animals),
  breakUpsDisabled: collector.finish("breakUpsDisabled", values.breakUpsDisabled),
  childChoice: collector.finish("childChoice", values.childChoice),
  cosmetics: collector.finish("cosmetics", values.cosmetics),
  hasUpperFloor: collector.finish("hasUpperFloor", values.hasUpperFloor),
  heartLevels: collector.finish("heartLevels", values.heartLevels),
  mineFloor: collector.finish("mineFloor", values.mineFloor),
  mountAppearances: collector.finish("mountAppearances", values.mountAppearances),
  museum: collector.finish("museum", values.museum),
  petCosmetics: collector.finish("petCosmetics", values.petCosmetics),
  petSkins: collector.finish("petSkins", values.petSkins),
  questStates: collector.finish("questStates", values.questStates),
  reachedSeason: collector.finish("reachedSeason", values.reachedSeason),
  renown: collector.finish("renown", values.renown),
  skillLevels: collector.finish("skillLevels", values.skillLevels),
  spells: collector.finish("spells", values.spells),
  unlockedPerks: collector.finish("unlockedPerks", values.unlockedPerks),
  villagerRelationships: collector.finish("villagerRelationships", values.villagerRelationships),
});

// ─── Field readers ──────────────────────────────────────────────────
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
  { fields, path }: { fields: readonly FieldKey[]; path: string },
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
  { fields, path }: { fields: readonly FieldKey[]; path: string },
  collector: Collector,
): void => {
  if (count > 0) {
    collector.report({ code: "unreadable-entries", count, path }, fields);
  }
};

interface IdListSpec<Value extends string> {
  field: FieldKey;
  isTracked: (id: string) => id is Value;
  isUntracked?: (id: string) => boolean;
  path: DiagnosticIdSource;
}

/**
 * The tracked IDs in `ids`, or `undefined` when the list couldn't be read. Every other ID is
 * untracked when `isUntracked` knows it, and otherwise reported as unrecognized.
 */
const knownIdSet = <Value extends string>(
  ids: string[] | undefined,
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

/** Reports each animal a per-animal record names that the tracker doesn't know. */
const reportUnknownAnimals = (
  byAnimal: Record<string, string[]>,
  { fields, path }: { fields: readonly FieldKey[]; path: DiagnosticIdSource },
  collector: Collector,
): void => {
  for (const animalId of Object.keys(byAnimal)) {
    if (!Object.hasOwn(trackerData.animals, animalId)) {
      collector.report({ code: "unknown-id", id: animalId, path }, fields);
    }
  }
};

interface ScalarSpec<Value> {
  field: FieldKey;
  isValid: (raw: unknown) => raw is Value;
  path: string;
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

const isVersionPart = (value: unknown): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const isGameVersion = (raw: unknown): raw is GameVersion => {
  if (!isSaveSection(raw)) {
    return false;
  }
  return (
    isVersionPart(raw.major) &&
    isVersionPart(raw.minor) &&
    isVersionPart(raw.patch) &&
    (raw.pre === null || typeof raw.pre === "string")
  );
};

const isWeather = (raw: unknown): raw is Weather => (WEATHERS as readonly unknown[]).includes(raw);

/**
 * Today's entry in `gamedata.weather.forecast`, which holds one weather for each day of the season.
 * The game's load menu reads it the same way. Weather the season can't have counts as unreadable.
 */
const readTodaysWeather = (
  forecast: unknown,
  today: GameDate,
  collector: Collector,
): undefined | Weather => {
  const path = "gamedata.weather.forecast";
  if (forecast === undefined) {
    collector.report({ code: "absent", path }, ["weather"]);
    return undefined;
  }
  const raw: unknown = Array.isArray(forecast) ? forecast[today.day - 1] : undefined;
  if (!isWeather(raw) || !isWeatherInSeason(raw, today.season)) {
    collector.report({ code: "invalid-value", path }, ["weather"]);
    return undefined;
  }
  return raw;
};

/** Quest IDs from `quests.active_quests`, a list of `{ quest_name }` objects. */
const readActiveQuestNames = (raw: unknown, collector: Collector): string[] | undefined => {
  const path = "quests.active_quests";
  if (raw === undefined) {
    collector.report({ code: "absent", path }, ["questStates"]);
    return undefined;
  }
  if (!Array.isArray(raw)) {
    collector.report({ code: "not-a-list", path }, ["questStates"]);
    return undefined;
  }
  const names = activeQuestNames(raw);
  reportUnreadableEntries(raw.length - names.length, { fields: ["questStates"], path }, collector);
  return names;
};

const activeQuestNames = (entries: unknown[]): string[] => {
  const names: string[] = [];
  for (const entry of entries) {
    const name = isSaveSection(entry) ? entry.quest_name : undefined;
    if (typeof name === "string") {
      names.push(name);
    }
  }
  return names;
};

// ─── Season derivation ─────────────────────────────────────────────

const GAME_SEASON = DAYS_PER_SEASON * GAME_DAY;

const deriveReachedSeason = (date: unknown): Season => {
  if (typeof date !== "number" || date < 0) {
    return "spring";
  }
  const seasonIndex = Math.floor(date / GAME_SEASON) % SEASON_ORDER.length;
  if (date >= SEASON_ORDER.length * GAME_SEASON) {
    return "winter";
  }
  return seasonFromOrdinal(seasonIndex);
};

// ─── Validation ─────────────────────────────────────────────────────

/**
 * Whether `data` looks like a player save: an object with at least one progress field of the
 * expected shape. This recognizes the file; {@link extractSaveProgress} validates each field.
 */
const isPlayerSaveSection = (data: unknown): data is SaveSection => {
  if (!isSaveSection(data)) {
    return false;
  }
  return (
    typeof data.disable_break_ups === "boolean" ||
    Array.isArray(data.items_acquired) ||
    Array.isArray(data.recipe_unlocks) ||
    Array.isArray(data.cosmetic_unlocks) ||
    isSaveSection(data.animal_variant_unlocks) ||
    isSaveSection(data.items_sold) ||
    Array.isArray(data.spells_learned) ||
    Array.isArray(data.perks) ||
    Array.isArray(data.pet_cosmetic_sets_unlocked) ||
    Array.isArray(data.pet_skin_unlocks)
  );
};

export { SavArchiveError, parseSavArchive as unpackSavFile } from "./parse-sav.js";
export type { SaveBundle, SaveSection } from "./save-bundle.js";
export {
  extractSave,
  extractSaveProgress,
  isPlayerSaveSection,
  isSaveImportWarning,
  progressOfExtraction,
};
export type {
  ExtractedField,
  ExtractedProgressKey,
  FieldCompleteness,
  GameVersion,
  SaveDayFields,
  SaveDiagnostic,
  SaveExtraction,
  SaveFields,
  SaveIdentity,
  SaveImportReport,
  SaveImportWarning,
};
