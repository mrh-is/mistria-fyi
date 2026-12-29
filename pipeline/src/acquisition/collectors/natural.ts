import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type {
  ActivityId,
  AvailabilityCondition,
  LocationId,
  MonsterId,
  WaterType,
} from "#lib/types/acquisition.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type {
  AnimalId,
  CosmeticId,
  FestivalId,
  ItemId,
  MinesBiomeId,
  PerkId,
  PetCosmeticSetId,
  QuestId,
  Season,
  Weather,
} from "#lib/types/tracker-data.js";
import { isNonEmptyArray } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { forEachItem, minesBiomeId } from "../../extractor-helpers.js";
import { ANIMAL_FEEDING_REWARDS, MINE_SUBCAT_TO_BIOME } from "../../overrides/game-facts.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

export const collectNaturalSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
  petCosmeticAccumulator?: SourceAccumulator<"petCosmetics">,
  sharedDiagnostics?: PipelineDiagnostics,
): void => {
  const diagnostics = sharedDiagnostics ?? new PipelineDiagnostics();
  collectFishSources(fiddle, accumulator);
  collectBugSources(fiddle, accumulator);
  collectForageSources(fiddle, accumulator);
  collectMineForageableSources(fiddle, accumulator, diagnostics);
  collectCropSources(fiddle, accumulator);
  collectTreeSources(fiddle, accumulator);
  collectMonsterDropSources(fiddle, accumulator, cosmeticAccumulator, petCosmeticAccumulator);
  collectAnimalProductSources(fiddle, accumulator);
  collectEarthlyEssenceCosmeticSources(fiddle, cosmeticAccumulator);
  collectMistSightSources(fiddle, accumulator, cosmeticAccumulator);
  collectPumpkinPatchSources(fiddle, accumulator);
  if (!sharedDiagnostics) {
    diagnostics.validate();
  }
};

const buildNaturalAvailability = (
  data: Record<string, unknown>,
): AvailabilityCondition | undefined => {
  const conditions: AvailabilityCondition[] = [];

  const seasons = parseSeasonsArray(data.seasons);
  if (seasons) {
    conditions.push({ seasons, type: "season" });
  }

  const weathers = parseWeathersArray(data.weather);
  if (weathers) {
    conditions.push({ type: "weather", weathers });
  }

  const hours = parseHours(data.hours);
  if (hours) {
    conditions.push({ end: hours[1], start: hours[0], type: "time" });
  }

  if (conditions.length === 0) {
    return undefined;
  }
  if (conditions.length === 1) {
    return simplifyAvailabilityCondition(conditions[0]);
  }
  return simplifyAvailabilityCondition({
    conditions: conditions as NonEmptyArray<AvailabilityCondition>,
    type: "all",
  });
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
      accumulator.add(itemId as ItemId, { type: "animal_product" });
    }
  });

  const ranching = fiddle.ranching as Record<string, unknown> | undefined;
  const animals = ranching?.animals as Record<string, Record<string, unknown>> | undefined;
  for (const [animalId, animal] of Object.entries(animals ?? {})) {
    if (animalId === "default") {
      continue;
    }

    const production = animal.production as Record<string, Record<string, unknown>> | undefined;
    for (const [group, products] of Object.entries(production ?? {})) {
      for (const field of ["normal_product", "golden_product"]) {
        const itemId = products[field];
        if (itemId === undefined) {
          continue;
        }
        if (typeof itemId !== "string" || !itemIds.has(itemId)) {
          throw new Error(
            `ranching.animals.${animalId}.production.${group}.${field} references unknown item ${JSON.stringify(itemId)}`,
          );
        }
        accumulator.add(itemId as ItemId, {
          animalId: animalId as AnimalId,
          type: "animal_product",
        });
      }
    }
  }
};

const collectBugSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const bugs = fiddle.bugs as Record<string, Record<string, unknown>> | undefined;
  if (!bugs) {
    return;
  }

  for (const [bugId, data] of Object.entries(bugs)) {
    if (bugId === "default" || typeof data !== "object" || data === null) {
      continue;
    }

    const availability = buildNaturalAvailability(data);
    const locations = parseStringArray(data.locations);
    const locationIds = locations?.map((l) => l as LocationId);

    accumulator.add(bugId as ItemId, {
      ...(availability ? { availability } : {}),
      ...(locationIds && isNonEmptyArray(locationIds) ? { locationIds } : {}),
      type: "bug_catch",
    });
  }
};

const collectCropSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const items = fiddle.items as
    | Record<string, Record<string, Record<string, Record<string, unknown>>>>
    | undefined;
  if (!items?.other?.crops_and_forage) {
    return;
  }

  const prototypes = fiddle.object_prototypes as
    | { crop?: Record<string, Record<string, unknown> | undefined> }
    | undefined;

  for (const [itemId, item] of Object.entries(items.other.crops_and_forage)) {
    if (itemId === "default" || typeof item !== "object" || item === null) {
      continue;
    }

    const tags = Array.isArray(item.tags)
      ? (item.tags as unknown[]).filter((v): v is string => typeof v === "string")
      : [];

    if (!tags.includes("seed") || typeof item.sapling === "string" || tags.includes("sapling")) {
      continue;
    }
    const cropObject = item.crop_object;
    if (typeof cropObject !== "string" || cropObject.length === 0) {
      throw new Error(`Seed "${itemId}" has a missing or invalid crop_object`);
    }
    const prototype = prototypes?.crop?.[cropObject];
    if (!prototype || typeof prototype !== "object" || Array.isArray(prototype)) {
      throw new Error(`Seed "${itemId}" crop "${cropObject}" has a missing or invalid prototype`);
    }
    const seasons = parseCropSeasons(prototype.seasons, itemId, cropObject);
    accumulator.add(cropObject as ItemId, {
      ...(seasons ? { availability: { seasons, type: "season" as const } } : {}),
      seedItemId: itemId as ItemId,
      type: "crop",
    });
    // Plant.gml & Crops.gml restrict seasons only on the farm. The carpenter upgrade
    // rewards the first greenhouse blueprint (story_quests.toml); construction & seed
    // inventory are not tracked, so this records access to the route, like other sources.
    accumulator.add(cropObject as ItemId, {
      availability: {
        questId: "upgrade_the_carpenters_shop" as QuestId,
        state: "completed",
        type: "quest",
      },
      greenhouse: true,
      seedItemId: itemId as ItemId,
      type: "crop",
    });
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
  if (
    !Array.isArray(values) ||
    values.length === 0 ||
    values.some((season) => !SEASONS.includes(season as Season)) ||
    new Set(values).size !== values.length
  ) {
    throw new Error(
      `Seed "${seedId}" crop "${cropId}" has missing or invalid seasons: ${JSON.stringify(value)}`,
    );
  }
  return values.length === SEASONS.length ? undefined : (values as NonEmptyArray<Season>);
};

const collectEarthlyEssenceCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
): void => {
  if (!cosmeticAccumulator) {
    return;
  }

  const misc = fiddle.misc as Record<string, unknown> | undefined;
  const earthlyEssence = misc?.earthly_essence as Record<string, unknown[]> | undefined;
  if (!earthlyEssence) {
    return;
  }

  for (const [season, entries] of Object.entries(earthlyEssence)) {
    if (!Array.isArray(entries)) {
      continue;
    }

    for (const entry of entries) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const obj = entry as Record<string, unknown>;
      if (obj.item_id === "cosmetic" && typeof obj.inner_data === "string") {
        cosmeticAccumulator.add(obj.inner_data as CosmeticId, {
          activity: "crop_harvest" as const,
          availability: { seasons: [season as Season], type: "season" as const },
          perkId: "earthly_essence" as PerkId,
          type: "perk_drop",
        });
      }
    }
  }
};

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

type FishRarity = (typeof RARITY_ORDER)[number];

export const buildBaitRanges = (fiddle: ParsedGameData): BaitRange[] => {
  const items = fiddle.items as
    | Record<string, Record<string, Record<string, Record<string, unknown>>>>
    | undefined;
  const baits = items?.other?.apiaries_and_terrariums;
  if (!baits) {
    return [];
  }

  const ranges: BaitRange[] = [];
  for (const [itemId, item] of Object.entries(baits)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const tags = Array.isArray(item.tags)
      ? (item.tags as unknown[]).filter((v): v is string => typeof v === "string")
      : [];
    if (!tags.includes("fish_bait")) {
      continue;
    }

    const attract = item.attract as Record<string, unknown> | undefined;
    if (!attract) {
      continue;
    }

    const minRarity = attract.min_rarity;
    const maxRarity = attract.max_rarity;
    if (typeof maxRarity !== "string") {
      continue;
    }

    const minIdx = typeof minRarity === "number" ? 0 : rarityIndex(minRarity as string);
    const maxIdx = rarityIndex(maxRarity);

    ranges.push({ itemId: itemId as ItemId, maxIdx, minIdx });
  }
  return ranges;
};

export const buildFishBiomeMap = (fiddle: ParsedGameData): Map<string, MinesBiomeId> => {
  const dungeons = fiddle.dungeons as Record<string, unknown> | undefined;
  const dungeonsInner = dungeons?.dungeons as Record<string, unknown> | undefined;
  const rawBiomes = dungeonsInner?.biomes;
  if (!Array.isArray(rawBiomes)) {
    return new Map();
  }

  const map = new Map<string, MinesBiomeId>();
  for (const biome of rawBiomes) {
    if (typeof biome !== "object" || biome === null) {
      continue;
    }
    const b = biome as Record<string, unknown>;
    const name = b.name as string | undefined;
    if (!name) {
      continue;
    }

    const biomeId = minesBiomeId(name);

    const votes = b.votes as Record<string, unknown> | undefined;
    const fishEntries = votes?.fish;
    if (!Array.isArray(fishEntries)) {
      continue;
    }
    for (const entry of fishEntries) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const obj = entry as Record<string, unknown>;
      const fishObj = obj.object as string | undefined;
      if (fishObj) {
        map.set(fishObj, biomeId);
      }
    }
  }
  return map;
};

const collectFishSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const fish = fiddle.fish as Record<string, Record<string, unknown>> | undefined;
  if (!fish) {
    return;
  }

  const baitRanges = buildBaitRanges(fiddle);
  const fishBiomeMap = buildFishBiomeMap(fiddle);

  for (const [fishId, data] of Object.entries(fish)) {
    if (fishId === "default" || typeof data !== "object" || data === null) {
      continue;
    }

    const isChest = data.is_chest as boolean | undefined;
    if (isChest) {
      continue;
    }

    const targetId = ((data.item as string | undefined) ?? fishId) as ItemId;

    const { retrieval } = data;
    const retrievalArr = stringOrStringArray(retrieval);

    const methods = new Set(retrievalArr.length > 0 ? retrievalArr : ["fishing"]);
    const isBaitOnly = data.bait_only === true;
    const rarity = data.rarity as string | undefined;

    if (isBaitOnly) {
      if (!methods.has("fishing") || !methods.has("mines")) {
        throw new Error(
          `bait_only fish "${fishId}" has unexpected retrieval [${[...methods].join(", ")}]; expected ["fishing", "mines"]`,
        );
      }
      if (!rarity) {
        throw new Error(`bait_only fish "${fishId}" is missing a rarity`);
      }
      const baitItemIds = matchingBaitItemIds(rarity, baitRanges);
      if (baitItemIds.length === 0) {
        throw new Error(`bait_only fish "${fishId}" (rarity "${rarity}") matches no bait items`);
      }
      accumulator.add(targetId, {
        baitItemIds: baitItemIds as NonEmptyArray<ItemId>,
        type: "bait_fish",
      });
      continue;
    }

    if (methods.has("fish_trap")) {
      if (methods.size !== 1) {
        throw new Error(
          `fish_trap fish "${fishId}" has unexpected extra retrieval methods: [${[...methods].join(", ")}]`,
        );
      }
      if (!rarity) {
        throw new Error(`fish_trap fish "${fishId}" is missing a rarity`);
      }
      const baitItemIds = matchingBaitItemIds(rarity, baitRanges);
      if (baitItemIds.length === 0) {
        throw new Error(`fish_trap fish "${fishId}" (rarity "${rarity}") matches no bait items`);
      }
      accumulator.add(targetId, {
        baitItemIds: baitItemIds as NonEmptyArray<ItemId>,
        type: "fish_trap",
      });
      continue;
    }

    if (methods.has("mines")) {
      if (methods.size !== 1) {
        throw new Error(
          `mines fish "${fishId}" has unexpected extra retrieval methods: [${[...methods].join(", ")}]`,
        );
      }
      const biomeId = fishBiomeMap.get(fishId);
      accumulator.add(targetId, {
        type: "mine_fish",
        ...(biomeId ? { biomeId } : {}),
      });
      continue;
    }

    const waterTypes = parseWaterTypes(data.water_type);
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

    const unknownMethods = [...methods].filter((m) => m !== "fishing" && m !== "divespot");
    if (unknownMethods.length > 0) {
      throw new Error(
        `fish "${fishId}" has unknown retrieval methods: [${unknownMethods.join(", ")}]`,
      );
    }
  }
};

const collectForageSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const forageables = fiddle.forageables as Record<string, unknown> | undefined;
  if (!forageables) {
    return;
  }

  const seasons = new Set<string>(SEASONS);

  for (const [key, data] of Object.entries(forageables)) {
    if (seasons.has(key)) {
      continue;
    }
    if (!Array.isArray(data)) {
      continue;
    }
    for (const entry of data) {
      const itemId = typeof entry === "string" ? entry : undefined;
      if (itemId) {
        accumulator.add(itemId as ItemId, { type: "forage" });
      }
    }
  }

  for (const season of SEASONS) {
    const seasonData = forageables[season] as Record<string, unknown> | undefined;
    if (!seasonData) {
      continue;
    }

    for (const rarityGroup of Object.values(seasonData)) {
      if (!Array.isArray(rarityGroup)) {
        continue;
      }
      for (const entry of rarityGroup) {
        const itemId = forageEntryItemId(entry);
        if (itemId) {
          accumulator.add(itemId as ItemId, {
            availability: { seasons: [season], type: "season" },
            type: "forage",
          });
        }
      }
    }
  }
};

const collectMineForageableSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  diagnostics: PipelineDiagnostics,
): void => {
  forEachItem(fiddle, (itemId, item, topCat, subCat) => {
    const tags = Array.isArray(item.tags)
      ? (item.tags as unknown[]).filter((v): v is string => typeof v === "string")
      : [];

    if (!tags.includes("mines_forageable")) {
      return;
    }

    const biomeId = topCat === "mines" ? MINE_SUBCAT_TO_BIOME[subCat] : undefined;
    if (!biomeId) {
      diagnostics.add({
        fieldPath: `items.${topCat}.${subCat}.${itemId}`,
        kind: "biome-less-forageable",
        message: `mines_forageable "${itemId}" has no biome mapping (${topCat}/${subCat})`,
        targetId: itemId,
      });
      return;
    }

    accumulator.add(itemId as ItemId, { biomeId, type: "mine" });
  });
};

const collectMistSightSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
): void => {
  const misc = fiddle.misc as Record<string, unknown> | undefined;
  const table = misc?.mist_sight_table;
  if (!Array.isArray(table)) {
    return;
  }

  for (const entry of table) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const obj = entry as Record<string, unknown>;

    if (obj.item_id === "cosmetic" && typeof obj.inner_data === "string") {
      cosmeticAccumulator?.add(obj.inner_data as CosmeticId, {
        perkId: "mist_sight" as PerkId,
        type: "perk",
      });
    } else if (typeof obj.item_id === "string" && obj.item_id !== "unidentified_artifact") {
      accumulator.add(obj.item_id as ItemId, {
        perkId: "mist_sight" as PerkId,
        type: "perk",
      });
    }
  }
};

const collectMonsterDropSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
  petCosmeticAccumulator?: SourceAccumulator<"petCosmetics">,
): void => {
  const monsters = fiddle.monsters as Record<string, Record<string, unknown>> | undefined;
  if (!monsters || Object.keys(monsters).length === 0) {
    return;
  }

  // Mines vote tables are the source of truth for monster drops; non-Mines monsters are excluded.
  // In 1.0.8, these variants have drops but no Mines spawns:
  // mistrilclod, rockclod_purple, and sapling_orange_mini.
  const dungeons = fiddle.dungeons as Record<string, unknown> | undefined;
  const dungeonData = dungeons?.dungeons as Record<string, unknown> | undefined;
  const rawBiomes = dungeonData?.biomes;
  if (!Array.isArray(rawBiomes)) {
    throw new TypeError("Expected dungeons.dungeons.biomes to be an array");
  }

  const spawnedMonsterIds = new Set<string>();

  for (const rawBiome of rawBiomes) {
    if (typeof rawBiome !== "object" || rawBiome === null) {
      continue;
    }
    const { votes } = rawBiome as Record<string, unknown>;
    if (typeof votes !== "object" || votes === null) {
      continue;
    }

    for (const [voteKind, candidates] of Object.entries(votes)) {
      if (!voteKind.endsWith("enemy") || !Array.isArray(candidates)) {
        continue;
      }

      for (const candidate of candidates) {
        if (typeof candidate !== "object" || candidate === null) {
          continue;
        }
        const monsterId = (candidate as Record<string, unknown>).object;
        if (typeof monsterId === "string") {
          spawnedMonsterIds.add(monsterId);
        }
      }
    }
  }

  if (spawnedMonsterIds.size === 0) {
    throw new Error("No monster IDs found in dungeons.dungeons.biomes");
  }

  for (const [, monstersOfType] of Object.entries(monsters)) {
    if (typeof monstersOfType !== "object" || monstersOfType === null) {
      continue;
    }

    for (const [monsterId, monster] of Object.entries(monstersOfType)) {
      if (monsterId === "default" || typeof monster !== "object" || monster === null) {
        continue;
      }
      if (!spawnedMonsterIds.has(monsterId)) {
        continue;
      }

      const monsterData = monster as Record<string, unknown>;
      const drops = Array.isArray(monsterData.drops) ? monsterData.drops : [];

      for (const drop of drops) {
        if (typeof drop !== "object" || drop === null) {
          continue;
        }
        const dropObj = drop as Record<string, unknown>;
        const itemId = dropObj.item as ItemId | undefined;
        if (itemId) {
          accumulator.add(itemId, {
            monsterId: monsterId as MonsterId,
            type: "monster",
          });
        }
        const cosmeticId = dropObj.cosmetic as CosmeticId | undefined;
        if (cosmeticId && cosmeticAccumulator) {
          cosmeticAccumulator.add(cosmeticId, {
            monsterId: monsterId as MonsterId,
            type: "monster",
          });
        }
        const petCosmeticId = dropObj.pet_cosmetic as PetCosmeticSetId | undefined;
        if (petCosmeticId && petCosmeticAccumulator) {
          petCosmeticAccumulator.add(petCosmeticId, {
            monsterId: monsterId as MonsterId,
            type: "monster",
          });
        }
      }
    }
  }
};

const collectPumpkinPatchSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const misc = fiddle.misc as Record<string, unknown> | undefined;
  const options = misc?.pumpkin_patch_options;
  if (!Array.isArray(options)) {
    return;
  }

  for (const entry of options) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const itemId = (entry as Record<string, unknown>).item as ItemId | undefined;
    if (itemId) {
      accumulator.add(itemId, {
        activityId: "pumpkin_patch" as ActivityId,
        availability: { seasons: ["fall"], type: "season" as const },
        festivalId: "harvest" as FestivalId,
        type: "festival_activity",
      });
    }
  }
};

const collectTreeSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const items = fiddle.items as
    | Record<string, Record<string, Record<string, Record<string, unknown>>>>
    | undefined;
  if (!items?.other?.crops_and_forage) {
    return;
  }

  for (const [itemId, item] of Object.entries(items.other.crops_and_forage)) {
    if (itemId === "default" || typeof item !== "object" || item === null) {
      continue;
    }

    const tags = Array.isArray(item.tags)
      ? (item.tags as unknown[]).filter((v): v is string => typeof v === "string")
      : [];

    if (tags.includes("sapling")) {
      const treeProduct = item.tree_product as ItemId | undefined;
      if (treeProduct) {
        accumulator.add(treeProduct, {
          saplingItemId: itemId as ItemId,
          type: "tree",
        });
      }
    }
  }
};

const matchingBaitItemIds = (rarity: string, baitRanges: BaitRange[]): ItemId[] => {
  const idx = rarityIndex(rarity);
  return baitRanges.filter((b) => idx >= b.minIdx && idx <= b.maxIdx).map((b) => b.itemId);
};

const parseHours = (hours: unknown): [number, number] | undefined => {
  if (hours === false || hours === undefined || hours === null) {
    return undefined;
  }
  if (Array.isArray(hours) && hours.length >= 2) {
    return [hours[0] as number, hours[1] as number];
  }
  return undefined;
};

const parseSeasonsArray = (seasons: unknown): NonEmptyArray<Season> | undefined => {
  if (seasons === false || seasons === undefined || seasons === null) {
    return undefined;
  }
  if (Array.isArray(seasons)) {
    const arr = seasons.filter((v): v is string => typeof v === "string") as Season[];
    if (arr.length === 0) {
      return undefined;
    }
    if (arr.length === 4) {
      return undefined;
    }
    return arr as NonEmptyArray<Season>;
  }
  return undefined;
};

/** Normalizes a TOML field that is either a single string or an array of strings. */
const stringOrStringArray = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string");
  }
  if (typeof value === "string") {
    return [value];
  }
  return [];
};

const forageEntryItemId = (entry: unknown): string | undefined => {
  if (typeof entry === "string") {
    return entry;
  }
  if (typeof entry === "object" && entry !== null) {
    return (entry as Record<string, unknown>).item as string | undefined;
  }
  return undefined;
};

const parseStringArray = (data: unknown): string[] | undefined => {
  if (data === false || data === undefined || data === null) {
    return undefined;
  }
  if (Array.isArray(data)) {
    const arr = data.filter((v): v is string => typeof v === "string");
    return arr.length > 0 ? arr : undefined;
  }
  return undefined;
};

const parseWaterTypes = (waterType: unknown): NonEmptyArray<WaterType> | undefined => {
  const arr = stringOrStringArray(waterType);
  if (arr.length === 0) {
    return undefined;
  }
  if (arr.length === 3) {
    return undefined;
  }
  return arr as NonEmptyArray<WaterType>;
};

const parseWeathersArray = (weathers: unknown): undefined | Weather[] => {
  if (weathers === false || weathers === undefined || weathers === null) {
    return undefined;
  }
  if (Array.isArray(weathers)) {
    const arr = weathers.filter((v): v is string => typeof v === "string") as Weather[];
    return arr.length > 0 ? arr : undefined;
  }
  return undefined;
};

const rarityIndex = (rarity: string): number => {
  const idx = RARITY_ORDER.indexOf(rarity as FishRarity);
  if (idx === -1) {
    throw new Error(`Unknown fish rarity "${rarity}"`);
  }
  return idx;
};
