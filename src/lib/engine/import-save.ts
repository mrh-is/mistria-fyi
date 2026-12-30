import type { SaveDay } from "#lib/engine/world-state.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { recordEntries } from "#lib/utils/record.js";

import { readAnimalCosmetics, readAnimals, readMistmare } from "./import-save/animal-readers.js";
import { createCollector } from "./import-save/collector.js";
import type { Collector } from "./import-save/collector.js";
import type {
  ExtractedProgressKey,
  GameVersion,
  SaveExtraction,
  SaveFields,
  SaveImportWarning,
} from "./import-save/extraction.js";
import { isSaveImportWarning } from "./import-save/extraction.js";
import {
  readAlmanacProgress,
  readCosmetics,
  readMuseum,
  readPlayerUnlocks,
} from "./import-save/item-readers.js";
import { readHousehold } from "./import-save/people-readers.js";
import { creditQuestRecipes } from "./import-save/quest-readers.js";
import { createSectionReader, readScalar } from "./import-save/section-reader.js";
import type { SectionReader } from "./import-save/section-reader.js";
import { readWorldProgress } from "./import-save/world-readers.js";
import type { SaveBundle, SaveSection } from "./save-bundle.js";
import { isSaveSection } from "./save-bundle.js";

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
      ...(extraction.day.year === undefined ? {} : { year: extraction.day.year }),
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
  }: Readonly<{
    collections: DeepReadonly<ReturnType<typeof readCollections>["values"]>;
    household: DeepReadonly<ReturnType<typeof readHousehold>>;
    world: DeepReadonly<ReturnType<typeof readWorldProgress>>;
  }>,
  collector: Collector,
): SaveExtraction => {
  const { creationVersion, playtime } = readIdentity(bundle, collector);
  const fields = finishSaveFields({ ...collections, ...world.values, ...household }, collector);
  const { today, weather } = world;
  return {
    day: {
      ...(today === undefined ? {} : { day: today.day }),
      ...(today === undefined || !Number.isSafeInteger(today.year) ? {} : { year: today.year }),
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

const readWorldFacts = (gamedata: SectionReader) =>
  gamedata.record("t2_world_facts", [
    "heartLevels",
    "renown",
    "questStates",
    "skillLevels",
    "villagerRelationships",
    "mountAppearances",
  ]);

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

const finishSaveFields = (
  values: { readonly [Key in ExtractedProgressKey]: ProgressState[Key] | undefined },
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

export { parseSavArchive as unpackSavFile } from "./parse-sav.js";
export { SavArchiveError } from "./sav-archive-error.js";
export type { SaveBundle, SaveSection } from "./save-bundle.js";
export { extractSave, extractSaveProgress, isPlayerSaveSection, progressOfExtraction };
