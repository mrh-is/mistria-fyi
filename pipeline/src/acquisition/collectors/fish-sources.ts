import type { ItemId, MinesBiomeId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
import type { NonEmptyArray } from "#lib/utils/record.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

import {
  childTables,
  optionalBoolean,
  optionalField,
  optionalString,
  stringsIn,
  tableAt,
  tablesIn,
} from "../../data-shapes.js";
import { minesBiomeId } from "../../extractor-helpers.js";
import { toItemId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { buildNaturalAvailability, parseLimit, parseWaterTypes } from "./natural-availability.js";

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
  readonly itemId: ItemId;
  readonly maxIdx: number;
  readonly minIdx: number;
}

const readBaitRarityBounds = (attract: Readonly<Record<string, unknown>>) => {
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
  const addBaitRange = (itemId: string, item: Readonly<Record<string, unknown>>): void => {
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
  const addBiomeFish = (biome: Readonly<Record<string, unknown>>): void => {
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
  readonly fishId: string;
  readonly methods: ReadonlySet<string>;
  readonly rarity: string | undefined;
  readonly targetId: ItemId;
}

const requireFishBait = (
  {
    fishId,
    kind,
    rarity,
  }: Readonly<{ fishId: string; kind: "bait_only" | "fish_trap"; rarity: string | undefined }>,
  baitRanges: readonly BaitRange[],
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
  baitRanges: readonly BaitRange[],
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  baitRanges: readonly BaitRange[],
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  fishBiomeMap: ReadonlyMap<string, MinesBiomeId>,
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  data: Readonly<Record<string, unknown>>,
  { fishId, targetId, methods }: Pick<FishAcquisition, "fishId" | "methods" | "targetId">,
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  {
    fishId,
    isBaitOnly,
    methods,
    rarity,
    targetId,
  }: FishAcquisition & Readonly<{ isBaitOnly: boolean }>,
  {
    baitRanges,
    fishBiomeMap,
  }: Readonly<{
    baitRanges: readonly BaitRange[];
    fishBiomeMap: ReadonlyMap<string, MinesBiomeId>;
  }>,
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const fish = tableAt(fiddle, "fish");
  if (!fish) {
    return;
  }

  const baitRanges = buildBaitRanges(fiddle);
  const fishBiomeMap = buildFishBiomeMap(fiddle);

  const addFish = (fishId: string, data: Readonly<Record<string, unknown>>): void => {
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

const matchingBaitItemIds = (rarity: string, baitRanges: readonly BaitRange[]): ItemId[] => {
  const idx = rarityIndex(rarity);
  return baitRanges
    .filter((range) => idx >= range.minIdx && idx <= range.maxIdx)
    .map((range) => range.itemId);
};

const rarityIndex = (rarity: unknown): number => {
  const order: readonly unknown[] = RARITY_ORDER;
  const idx = order.indexOf(rarity);
  if (idx === -1) {
    throw new Error(`Unknown fish rarity ${JSON.stringify(rarity)}`);
  }
  return idx;
};

export { buildBaitRanges, buildFishBiomeMap, collectFishSources };
