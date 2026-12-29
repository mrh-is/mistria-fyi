import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition, WaterType } from "#lib/types/acquisition.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type { ItemId, MinesBiomeId, Season, Weather } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { isNonEmptyArray, isRecord } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import {
  childTables,
  describeLocation,
  expectNumberArray,
  expectOneOf,
  expectStringArray,
  optionalBoolean,
  optionalField,
  optionalString,
  stringsIn,
  tableAt,
  tableEntries,
  tablesIn,
} from "../../data-shapes.js";
import type { SourceFieldLocation } from "../../data-shapes.js";
import { PipelineDiagnostics } from "../../diagnostics.js";
import { forEachItem, minesBiomeId } from "../../extractor-helpers.js";
import {
  toActivityId,
  toAnimalId,
  toCosmeticId,
  toFestivalId,
  toItemId,
  toLocationId,
  toMonsterId,
  toPerkId,
  toPetCosmeticSetId,
  toQuestId,
  toWaterType,
} from "../../ids.js";
import { ANIMAL_FEEDING_REWARDS, MINE_SUBCAT_TO_BIOME } from "../../overrides/game-facts.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const collectEnvironmentSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  diagnostics: PipelineDiagnostics,
): void => {
  collectFishSources(fiddle, accumulator);
  collectBugSources(fiddle, accumulator);
  collectForageSources(fiddle, accumulator);
  collectMineForageableSources(fiddle, accumulator, diagnostics);
  collectCropSources(fiddle, accumulator);
  collectTreeSources(fiddle, accumulator);
};

const collectNaturalSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
  petCosmeticAccumulator?: SourceAccumulator<"petCosmetics">,
  sharedDiagnostics?: PipelineDiagnostics,
): void => {
  const diagnostics = sharedDiagnostics ?? new PipelineDiagnostics();
  collectEnvironmentSources(fiddle, accumulator, diagnostics);
  collectMonsterDropSources(fiddle, accumulator, cosmeticAccumulator, petCosmeticAccumulator);
  collectAnimalProductSources(fiddle, accumulator);
  collectEarthlyEssenceCosmeticSources(fiddle, cosmeticAccumulator);
  collectMistSightSources(fiddle, accumulator, cosmeticAccumulator);
  collectPumpkinPatchSources(fiddle, accumulator);
  if (!sharedDiagnostics) {
    diagnostics.validate();
  }
};

const appendNaturalTimeCondition = (
  data: Record<string, unknown>,
  conditions: AvailabilityCondition[],
): void => {
  const hours = parseHours(data);
  if (hours) {
    conditions.push({ end: hours[1], start: hours[0], type: "time" });
  }
};

const naturalAvailabilityConditions = (data: Record<string, unknown>): AvailabilityCondition[] => {
  const conditions: AvailabilityCondition[] = [];
  const seasons = parseSeasons(data);
  if (seasons) {
    conditions.push({ seasons, type: "season" });
  }

  const weathers = parseWeathers(data);
  if (weathers) {
    conditions.push({ type: "weather", weathers });
  }

  appendNaturalTimeCondition(data, conditions);
  return conditions;
};

const buildNaturalAvailability = (
  data: Record<string, unknown>,
): AvailabilityCondition | undefined => {
  const conditions = naturalAvailabilityConditions(data);

  if (!isNonEmptyArray(conditions)) {
    return undefined;
  }
  if (conditions.length === 1) {
    return simplifyAvailabilityCondition(conditions[0]);
  }
  return simplifyAvailabilityCondition({ conditions, type: "all" });
};

const collectAnimalProductSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const itemIds = new Set<string>();
  forEachItem(fiddle, (itemId, item) => {
    itemIds.add(itemId);
    if (
      Object.hasOwn(ANIMAL_FEEDING_REWARDS, itemId) &&
      Array.isArray(item.tags) &&
      item.tags.includes("animal_product")
    ) {
      accumulator.add(toItemId(itemId), { type: "animal_product" });
    }
  });

  const ranching = tableAt(fiddle, "ranching");
  const animals = tableAt(ranching, "animals");
  for (const [animalId, animal] of tableEntries(animals)) {
    const production = tableAt(animal, "production");
    for (const [group, products] of tableEntries(production)) {
      const addProduct = (field: string): void => {
        const itemId = products[field];
        if (itemId === undefined) {
          return;
        }
        if (typeof itemId !== "string" || !itemIds.has(itemId)) {
          throw new Error(
            `ranching.animals.${animalId}.production.${group}.${field} references unknown item ${JSON.stringify(itemId)}`,
          );
        }
        accumulator.add(toItemId(itemId), {
          animalId: toAnimalId(animalId),
          type: "animal_product",
        });
      };
      for (const field of ["normal_product", "golden_product"]) {
        addProduct(field);
      }
    }
  }
};

const collectBugSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const bugs = tableAt(fiddle, "bugs");
  if (!bugs) {
    return;
  }

  const realBugs = childTables(bugs).filter(([bugId]) => bugId !== "default");
  for (const [bugId, data] of realBugs) {
    const availability = buildNaturalAvailability(data);
    const locations = parseLimit(data, "locations");
    const locationIds = locations?.map((location) => toLocationId(location));

    accumulator.add(toItemId(bugId), {
      ...(availability ? { availability } : {}),
      ...(locationIds && isNonEmptyArray(locationIds) ? { locationIds } : {}),
      type: "bug_catch",
    });
  }
};

const requireCropPrototype = (
  item: Record<string, unknown>,
  itemId: string,
  cropPrototypes: ReturnType<typeof tableAt>,
) => {
  const cropObject = item.crop_object;
  if (typeof cropObject !== "string" || cropObject.length === 0) {
    throw new Error(`Seed "${itemId}" has a missing or invalid crop_object`);
  }
  const prototype = cropPrototypes?.[cropObject];
  if (!isRecord(prototype)) {
    throw new Error(`Seed "${itemId}" crop "${cropObject}" has a missing or invalid prototype`);
  }
  return { cropObject, prototype };
};

const collectCropSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const cropsAndForage = tableAt(fiddle, "items", "other", "crops_and_forage");
  if (!cropsAndForage) {
    return;
  }

  const cropPrototypes = tableAt(fiddle, "object_prototypes", "crop");

  const addCrop = (itemId: string, item: Record<string, unknown>): void => {
    const tags = stringsIn(item.tags);

    if (!tags.includes("seed") || typeof item.sapling === "string" || tags.includes("sapling")) {
      return;
    }
    const { cropObject, prototype } = requireCropPrototype(item, itemId, cropPrototypes);
    const seasons = parseCropSeasons(prototype.seasons, itemId, cropObject);
    accumulator.add(toItemId(cropObject), {
      ...(seasons ? { availability: { seasons, type: "season" as const } } : {}),
      seedItemId: toItemId(itemId),
      type: "crop",
    });
    // Plant.gml & Crops.gml restrict seasons only on the farm. The carpenter upgrade
    // rewards the first greenhouse blueprint (story_quests.toml); construction & seed
    // inventory are not tracked, so this records access to the route, like other sources.
    accumulator.add(toItemId(cropObject), {
      availability: {
        questId: toQuestId("upgrade_the_carpenters_shop"),
        state: "completed",
        type: "quest",
      },
      greenhouse: true,
      seedItemId: toItemId(itemId),
      type: "crop",
    });
  };
  const realItems = childTables(cropsAndForage).filter(([itemId]) => itemId !== "default");
  for (const [itemId, item] of realItems) {
    addCrop(itemId, item);
  }
};

const parseCropSeasons = (
  value: unknown,
  seedId: string,
  cropId: string,
): NonEmptyArray<Season> | undefined => {
  // `crop.toml`'s default -1 is a required-field sentinel, not all seasons.
  // Crops.gml passes explicit season names through wrap_in_array & deserialize_array_bool.
  const values = typeof value === "string" ? [value] : value;
  const seasons = stringsIn(values).filter((season) => hasMember(ALL_SEASONS, season));
  if (
    !Array.isArray(values) ||
    !isNonEmptyArray(seasons) ||
    seasons.length !== values.length ||
    new Set(seasons).size !== seasons.length
  ) {
    throw new Error(
      `Seed "${seedId}" crop "${cropId}" has missing or invalid seasons: ${JSON.stringify(value)}`,
    );
  }
  return seasons.length === SEASONS.length ? undefined : seasons;
};

const collectEarthlyEssenceCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
): void => {
  if (!cosmeticAccumulator) {
    return;
  }

  const misc = tableAt(fiddle, "misc");
  const earthlyEssence = tableAt(misc, "earthly_essence");
  if (!earthlyEssence) {
    return;
  }

  for (const [season, entries] of Object.entries(earthlyEssence)) {
    for (const entry of tablesIn(entries)) {
      if (entry.item_id === "cosmetic" && typeof entry.inner_data === "string") {
        cosmeticAccumulator.add(toCosmeticId(entry.inner_data), {
          activity: "crop_harvest" as const,
          availability: {
            seasons: [expectOneOf(SEASONS, season, "misc.earthly_essence season")],
            type: "season" as const,
          },
          perkId: toPerkId("earthly_essence"),
          type: "perk_drop",
        });
      }
    }
  }
};

const ALL_SEASONS = new Set<Season>(SEASONS);

const WATER_TYPES = ["ocean", "pond", "river"];

const RARITY_ORDER = [
  "junk",
  "ultra_common",
  "very_very_common",
  "very_common",
  "common",
  "uncommon",
  "rare",
  "very_rare",
] as const;

interface BaitRange {
  itemId: ItemId;
  maxIdx: number;
  minIdx: number;
}

const readBaitRarityBounds = (attract: Record<string, unknown>) => {
  const minRarity = attract.min_rarity;
  const maxRarity = attract.max_rarity;
  if (typeof maxRarity !== "string") {
    return;
  }

  const minIdx = typeof minRarity === "number" ? 0 : rarityIndex(minRarity);
  const maxIdx = rarityIndex(maxRarity);
  return { maxIdx, minIdx };
};

const buildBaitRanges = (fiddle: ParsedGameData): BaitRange[] => {
  const baits = tableAt(fiddle, "items", "other", "apiaries_and_terrariums");
  if (!baits) {
    return [];
  }

  const ranges: BaitRange[] = [];
  const addBaitRange = (itemId: string, item: Record<string, unknown>): void => {
    const tags = stringsIn(item.tags);
    if (!tags.includes("fish_bait")) {
      return;
    }

    const attract = tableAt(item, "attract");
    if (!attract) {
      return;
    }

    const bounds = readBaitRarityBounds(attract);
    if (!bounds) {
      return;
    }
    ranges.push({ itemId: toItemId(itemId), ...bounds });
  };
  for (const [itemId, item] of childTables(baits)) {
    addBaitRange(itemId, item);
  }
  return ranges;
};

const buildFishBiomeMap = (fiddle: ParsedGameData): Map<string, MinesBiomeId> => {
  const dungeons = tableAt(fiddle, "dungeons");
  const dungeonsInner = tableAt(dungeons, "dungeons");
  const rawBiomes = dungeonsInner?.biomes;
  if (!Array.isArray(rawBiomes)) {
    return new Map();
  }

  const map = new Map<string, MinesBiomeId>();
  const addBiomeFish = (biome: Record<string, unknown>): void => {
    const name = optionalString(biome, "name");
    if (!hasText(name)) {
      return;
    }

    const biomeId = minesBiomeId(name);

    const votes = tableAt(biome, "votes");
    const fishEntries = votes?.fish;
    for (const entry of tablesIn(fishEntries)) {
      const fishObj = optionalString(entry, "object");
      if (hasText(fishObj)) {
        map.set(fishObj, biomeId);
      }
    }
  };
  for (const biome of tablesIn(rawBiomes)) {
    addBiomeFish(biome);
  }
  return map;
};

interface FishAcquisition {
  fishId: string;
  methods: Set<string>;
  rarity: string | undefined;
  targetId: ItemId;
}

const requireFishBait = (
  {
    fishId,
    kind,
    rarity,
  }: { fishId: string; kind: "bait_only" | "fish_trap"; rarity: string | undefined },
  baitRanges: BaitRange[],
): NonEmptyArray<ItemId> => {
  if (!hasText(rarity)) {
    throw new Error(`${kind} fish "${fishId}" is missing a rarity`);
  }
  const baitItemIds = matchingBaitItemIds(rarity, baitRanges);
  if (!isNonEmptyArray(baitItemIds)) {
    throw new Error(`${kind} fish "${fishId}" (rarity "${rarity}") matches no bait items`);
  }

  return baitItemIds;
};

const addBaitOnlyFish = (
  { fishId, targetId, methods, rarity }: FishAcquisition,
  baitRanges: BaitRange[],
  accumulator: SourceAccumulator<"items">,
): void => {
  if (!methods.has("fishing") || !methods.has("mines")) {
    throw new Error(
      `bait_only fish "${fishId}" has unexpected retrieval [${[...methods].join(", ")}]; expected ["fishing", "mines"]`,
    );
  }
  const baitItemIds = requireFishBait({ fishId, kind: "bait_only", rarity }, baitRanges);
  accumulator.add(targetId, {
    baitItemIds,
    type: "bait_fish",
  });
};

const addFishTrapFish = (
  { fishId, targetId, methods, rarity }: FishAcquisition,
  baitRanges: BaitRange[],
  accumulator: SourceAccumulator<"items">,
): void => {
  if (methods.size !== 1) {
    throw new Error(
      `fish_trap fish "${fishId}" has unexpected extra retrieval methods: [${[...methods].join(", ")}]`,
    );
  }
  const baitItemIds = requireFishBait({ fishId, kind: "fish_trap", rarity }, baitRanges);
  accumulator.add(targetId, {
    baitItemIds,
    type: "fish_trap",
  });
};

const addMineFish = (
  { fishId, targetId, methods }: Pick<FishAcquisition, "fishId" | "methods" | "targetId">,
  fishBiomeMap: Map<string, MinesBiomeId>,
  accumulator: SourceAccumulator<"items">,
): void => {
  if (methods.size !== 1) {
    throw new Error(
      `mines fish "${fishId}" has unexpected extra retrieval methods: [${[...methods].join(", ")}]`,
    );
  }
  const biomeId = fishBiomeMap.get(fishId);
  accumulator.add(targetId, {
    type: "mine_fish",
    ...(biomeId === undefined ? {} : { biomeId }),
  });
};

const assertOpenWaterRetrieval = (fishId: string, methods: ReadonlySet<string>): void => {
  const unknownMethods = [...methods].filter(
    (method) => method !== "fishing" && method !== "divespot",
  );
  if (unknownMethods.length > 0) {
    throw new Error(
      `fish "${fishId}" has unknown retrieval methods: [${unknownMethods.join(", ")}]`,
    );
  }
};

const addOpenWaterFish = (
  data: Record<string, unknown>,
  { fishId, targetId, methods }: Pick<FishAcquisition, "fishId" | "methods" | "targetId">,
  accumulator: SourceAccumulator<"items">,
): void => {
  const waterTypes = parseWaterTypes(data);
  const availability = buildNaturalAvailability(data);

  if (methods.has("fishing")) {
    accumulator.add(targetId, {
      ...(availability ? { availability } : {}),
      type: "fish",
      ...(waterTypes ? { waterTypes } : {}),
    });
  }

  if (methods.has("divespot")) {
    accumulator.add(targetId, {
      type: "dive",
      ...(waterTypes ? { waterTypes } : {}),
    });
  }

  assertOpenWaterRetrieval(fishId, methods);
};

const addRestrictedFish = (
  { fishId, isBaitOnly, methods, rarity, targetId }: { isBaitOnly: boolean } & FishAcquisition,
  {
    baitRanges,
    fishBiomeMap,
  }: { baitRanges: BaitRange[]; fishBiomeMap: Map<string, MinesBiomeId> },
  accumulator: SourceAccumulator<"items">,
): boolean => {
  if (isBaitOnly) {
    addBaitOnlyFish({ fishId, methods, rarity, targetId }, baitRanges, accumulator);
    return true;
  }

  if (methods.has("fish_trap")) {
    addFishTrapFish({ fishId, methods, rarity, targetId }, baitRanges, accumulator);
    return true;
  }

  if (methods.has("mines")) {
    addMineFish({ fishId, methods, targetId }, fishBiomeMap, accumulator);
    return true;
  }

  return false;
};

const collectFishSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const fish = tableAt(fiddle, "fish");
  if (!fish) {
    return;
  }

  const baitRanges = buildBaitRanges(fiddle);
  const fishBiomeMap = buildFishBiomeMap(fiddle);

  const addFish = (fishId: string, data: Record<string, unknown>): void => {
    const targetId = optionalField(data, "item", toItemId) ?? toItemId(fishId);

    const methods = new Set(parseLimit(data, "retrieval") ?? ["fishing"]);
    const isBaitOnly = data.bait_only === true;
    const rarity = optionalString(data, "rarity");

    if (
      addRestrictedFish(
        { fishId, isBaitOnly, methods, rarity, targetId },
        { baitRanges, fishBiomeMap },
        accumulator,
      )
    ) {
      return;
    }
    addOpenWaterFish(data, { fishId, methods, targetId }, accumulator);
  };
  const catchableFish = childTables(fish).filter(
    ([fishId, data]) => fishId !== "default" && optionalBoolean(data, "is_chest") !== true,
  );
  for (const [fishId, data] of catchableFish) {
    addFish(fishId, data);
  }
};

const collectUnseasonedForage = (
  forageables: Record<string, unknown>,
  accumulator: SourceAccumulator<"items">,
): void => {
  const seasons = new Set<string>(SEASONS);

  const addUnseasonedForage = (key: string, data: unknown): void => {
    if (seasons.has(key)) {
      return;
    }
    if (!Array.isArray(data)) {
      return;
    }
    for (const entry of data) {
      const itemId = typeof entry === "string" ? entry : undefined;
      if (hasText(itemId)) {
        accumulator.add(toItemId(itemId), { type: "forage" });
      }
    }
  };
  for (const [key, data] of Object.entries(forageables)) {
    addUnseasonedForage(key, data);
  }
};

const collectSeasonalForage = (
  forageables: Record<string, unknown>,
  accumulator: SourceAccumulator<"items">,
): void => {
  const addSeasonForage = (season: Season): void => {
    const seasonData = tableAt(forageables, season);
    if (!seasonData) {
      return;
    }

    const rarityGroups = Object.values(seasonData).filter((rarityGroup) =>
      Array.isArray(rarityGroup),
    );
    for (const rarityGroup of rarityGroups) {
      for (const entry of rarityGroup) {
        const itemId = forageEntryItemId(entry);
        if (hasText(itemId)) {
          accumulator.add(toItemId(itemId), {
            availability: { seasons: [season], type: "season" },
            type: "forage",
          });
        }
      }
    }
  };
  for (const season of SEASONS) {
    addSeasonForage(season);
  }
};

const collectForageSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const forageables = tableAt(fiddle, "forageables");
  if (!forageables) {
    return;
  }

  collectUnseasonedForage(forageables, accumulator);

  collectSeasonalForage(forageables, accumulator);
};

const collectMineForageableSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  diagnostics: PipelineDiagnostics,
): void => {
  forEachItem(fiddle, (itemId, item, topCat, subCat) => {
    const tags = stringsIn(item.tags);

    if (!tags.includes("mines_forageable")) {
      return;
    }

    const biomeId = topCat === "mines" ? MINE_SUBCAT_TO_BIOME[subCat] : undefined;
    if (biomeId === undefined) {
      diagnostics.add({
        fieldPath: `items.${topCat}.${subCat}.${itemId}`,
        kind: "biome-less-forageable",
        message: `mines_forageable "${itemId}" has no biome mapping (${topCat}/${subCat})`,
        targetId: itemId,
      });
      return;
    }

    accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
  });
};

const collectMistSightSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
): void => {
  const misc = tableAt(fiddle, "misc");
  const table = misc?.mist_sight_table;
  if (!Array.isArray(table)) {
    return;
  }

  for (const entry of tablesIn(table)) {
    if (entry.item_id === "cosmetic" && typeof entry.inner_data === "string") {
      cosmeticAccumulator?.add(toCosmeticId(entry.inner_data), {
        perkId: toPerkId("mist_sight"),
        type: "perk",
      });
    } else if (typeof entry.item_id === "string" && entry.item_id !== "unidentified_artifact") {
      accumulator.add(toItemId(entry.item_id), {
        perkId: toPerkId("mist_sight"),
        type: "perk",
      });
    }
  }
};

const addEnemyVotes = (candidates: unknown, spawnedMonsterIds: Set<string>): void => {
  for (const candidate of tablesIn(candidates)) {
    const monsterId = candidate.object;
    if (typeof monsterId === "string") {
      spawnedMonsterIds.add(monsterId);
    }
  }
};

const addBiomeSpawnsToSet = (rawBiomes: unknown[], spawnedMonsterIds: Set<string>): void => {
  const addBiomeSpawns = (rawBiome: Record<string, unknown>): void => {
    const { votes } = rawBiome;
    if (!isRecord(votes)) {
      return;
    }

    const enemyVotes = Object.entries(votes).filter(([voteKind]) => voteKind.endsWith("enemy"));
    for (const [, candidates] of enemyVotes) {
      addEnemyVotes(candidates, spawnedMonsterIds);
    }
  };
  for (const rawBiome of tablesIn(rawBiomes)) {
    addBiomeSpawns(rawBiome);
  }
};

const collectSpawnedMonsterIds = (fiddle: ParsedGameData): Set<string> => {
  const dungeons = tableAt(fiddle, "dungeons");
  const dungeonData = tableAt(dungeons, "dungeons");
  const rawBiomes = dungeonData?.biomes;
  if (!Array.isArray(rawBiomes)) {
    throw new TypeError("Expected dungeons.dungeons.biomes to be an array");
  }

  const spawnedMonsterIds = new Set<string>();

  addBiomeSpawnsToSet(rawBiomes, spawnedMonsterIds);

  if (spawnedMonsterIds.size === 0) {
    throw new Error("No monster IDs found in dungeons.dungeons.biomes");
  }
  return spawnedMonsterIds;
};

interface MonsterDropTargets {
  accumulator: SourceAccumulator<"items">;
  cosmeticAccumulator: SourceAccumulator<"cosmetics"> | undefined;
  petCosmeticAccumulator: SourceAccumulator<"petCosmetics"> | undefined;
}

const addMonsterDrop = (
  drop: Record<string, unknown>,
  monsterId: string,
  { accumulator, cosmeticAccumulator, petCosmeticAccumulator }: MonsterDropTargets,
): void => {
  const itemId = optionalField(drop, "item", toItemId);
  if (itemId !== undefined) {
    accumulator.add(itemId, {
      monsterId: toMonsterId(monsterId),
      type: "monster",
    });
  }
  const cosmeticId = optionalField(drop, "cosmetic", toCosmeticId);
  if (cosmeticId !== undefined && cosmeticAccumulator) {
    cosmeticAccumulator.add(cosmeticId, {
      monsterId: toMonsterId(monsterId),
      type: "monster",
    });
  }
  const petCosmeticId = optionalField(drop, "pet_cosmetic", toPetCosmeticSetId);
  if (petCosmeticId !== undefined && petCosmeticAccumulator) {
    petCosmeticAccumulator.add(petCosmeticId, {
      monsterId: toMonsterId(monsterId),
      type: "monster",
    });
  }
};

const collectSpawnedMonsterDrops = (
  monsters: Record<string, unknown>,
  spawnedMonsterIds: Set<string>,
  targets: MonsterDropTargets,
): void => {
  for (const [, monstersOfType] of childTables(monsters)) {
    const spawnedMonsters = childTables(monstersOfType).filter(
      ([monsterId]) => monsterId !== "default" && spawnedMonsterIds.has(monsterId),
    );
    for (const [monsterId, monster] of spawnedMonsters) {
      const drops = Array.isArray(monster.drops) ? monster.drops : [];

      for (const drop of tablesIn(drops)) {
        addMonsterDrop(drop, monsterId, targets);
      }
    }
  }
};

const collectMonsterDropSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
  petCosmeticAccumulator?: SourceAccumulator<"petCosmetics">,
): void => {
  const monsters = tableAt(fiddle, "monsters");
  if (!monsters || Object.keys(monsters).length === 0) {
    return;
  }

  // Mines vote tables are the source of truth for monster drops; non-Mines monsters are excluded.
  // In 1.0.8, these variants have drops but no Mines spawns:
  // mistrilclod, rockclod_purple, and sapling_orange_mini.
  const spawnedMonsterIds = collectSpawnedMonsterIds(fiddle);

  collectSpawnedMonsterDrops(monsters, spawnedMonsterIds, {
    accumulator,
    cosmeticAccumulator,
    petCosmeticAccumulator,
  });
};

const collectPumpkinPatchSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const misc = tableAt(fiddle, "misc");
  const options = misc?.pumpkin_patch_options;
  if (!Array.isArray(options)) {
    return;
  }

  for (const entry of tablesIn(options)) {
    const itemId = optionalField(entry, "item", toItemId);
    if (itemId !== undefined) {
      accumulator.add(itemId, {
        activityId: toActivityId("pumpkin_patch"),
        availability: { seasons: ["fall"], type: "season" as const },
        festivalId: toFestivalId("harvest"),
        type: "festival_activity",
      });
    }
  }
};

const collectTreeSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const cropsAndForage = tableAt(fiddle, "items", "other", "crops_and_forage");
  if (!cropsAndForage) {
    return;
  }

  const realItems = childTables(cropsAndForage).filter(([itemId]) => itemId !== "default");
  for (const [itemId, item] of realItems) {
    const tags = stringsIn(item.tags);

    if (tags.includes("sapling")) {
      const treeProduct = optionalField(item, "tree_product", toItemId);
      if (treeProduct !== undefined) {
        accumulator.add(treeProduct, {
          saplingItemId: toItemId(itemId),
          type: "tree",
        });
      }
    }
  }
};

const matchingBaitItemIds = (rarity: string, baitRanges: BaitRange[]): ItemId[] => {
  const idx = rarityIndex(rarity);
  return baitRanges
    .filter((range) => idx >= range.minIdx && idx <= range.maxIdx)
    .map((range) => range.itemId);
};

/** The start & end hours at `data.hours`, or `undefined` when it's absent or `false`. */
const parseHours = (data: Record<string, unknown>): [number, number] | undefined =>
  optionalField(data, "hours", (value, context) => {
    if (value === false) {
      return;
    }
    const hours = expectNumberArray(value, context);
    if (hours.length !== 2) {
      throw new Error(`Expected a start & end hour for ${describeLocation(context)}`);
    }
    return [hours[0], hours[1]];
  });

/**
 * The names at `data[key]` that limit where, when, or how something is found, or `undefined` when
 * the field is absent or `false`, which both mean no limit. An empty list or a repeated name throws,
 * because either could pass for no limit.
 */
const parseLimit = (
  data: Record<string, unknown>,
  key: string,
): NonEmptyArray<string> | undefined =>
  optionalField(data, key, (value, context) => {
    if (value === false) {
      return;
    }
    const names = stringOrStringArray(value, context);
    if (!isNonEmptyArray(names) || new Set(names).size !== names.length) {
      throw new Error(
        `Expected unique names for ${describeLocation(context)}, got ${JSON.stringify(value)}`,
      );
    }
    return names;
  });

const parseSeasons = (data: Record<string, unknown>): NonEmptyArray<Season> | undefined => {
  const seasons = parseLimit(data, "seasons")?.map((season) =>
    expectOneOf(SEASONS, season, "seasons"),
  );
  return seasons && isNonEmptyArray(seasons) && seasons.length < SEASONS.length
    ? seasons
    : undefined;
};

const parseWaterTypes = (data: Record<string, unknown>): NonEmptyArray<WaterType> | undefined => {
  const waterTypes = parseLimit(data, "water_type")?.map((type) =>
    toWaterType(expectOneOf(WATER_TYPES, type, "water_type")),
  );
  return waterTypes && isNonEmptyArray(waterTypes) && waterTypes.length < WATER_TYPES.length
    ? waterTypes
    : undefined;
};

const parseWeathers = (data: Record<string, unknown>): undefined | Weather[] =>
  parseLimit(data, "weather")?.map((weather) => expectOneOf(WEATHERS, weather, "weather"));

/** Normalizes a TOML field that is either a single string or an array of strings. */
const stringOrStringArray = (value: unknown, context: SourceFieldLocation): string[] =>
  typeof value === "string" ? [value] : expectStringArray(value, context);

const forageEntryItemId = (entry: unknown): string | undefined => {
  if (typeof entry === "string") {
    return entry;
  }
  if (isRecord(entry)) {
    return optionalString(entry, "item");
  }
  return undefined;
};

const rarityIndex = (rarity: unknown): number => {
  const order: readonly unknown[] = RARITY_ORDER;
  const idx = order.indexOf(rarity);
  if (idx === -1) {
    throw new Error(`Unknown fish rarity ${JSON.stringify(rarity)}`);
  }
  return idx;
};

export { buildBaitRanges, buildFishBiomeMap, collectNaturalSources };
