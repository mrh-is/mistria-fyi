import type { CosmeticId, ItemId } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { SourceAccumulator } from "../acquisition/source-accumulator.js";
import { stringsIn, tableAt } from "../data-shapes.js";
import { toCosmeticId, toItemId } from "../ids.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { ReviewedEntry } from "./entry.js";

const UNRESOLVED_COSMETIC_EXCLUSIONS: ReviewedEntry<boolean>[] = [
  {
    evidence:
      "player_assets.toml cosmetic has no reward; wiki March proposal describes furniture only",
    id: "back_gear_march_mistrian_shield",
    reason: "No known player acquisition path",
    value: true,
  },
  {
    evidence: "player_assets.toml cosmetic has no reward; wiki lists under Unknowns",
    id: "head_flower_hat",
    reason: "No known player acquisition path",
    value: true,
  },
];
const cosmeticExclusions = (fiddle: ParsedGameData): ReviewedEntry<boolean>[] => {
  const assets = tableAt(fiddle, "player_assets");
  const misc = tableAt(fiddle, "misc");
  const seridia = misc?.seridia_armor;
  if (
    seridia !== undefined &&
    (!Array.isArray(seridia) || seridia.some((id) => typeof id !== "string"))
  ) {
    throw new Error("Invalid native misc.seridia_armor");
  }
  return [
    ...Object.keys(assets ?? {})
      .filter((id) => /^baby_back_.+_(?:darker|lighter)$/u.test(id))
      .map((id) => ({
        evidence:
          "player_assets.toml carried-baby LUT with empty name and no player acquisition path",
        id,
        reason: "Internal baby-carrying presentation asset",
        value: true,
      })),
    ...stringsIn(seridia).map((id) => ({
      evidence: "misc.seridia_armor lists this player_assets entry as Seridia costume equipment",
      id,
      reason: "Villager outfit asset",
      value: true,
    })),
    ...UNRESOLVED_COSMETIC_EXCLUSIONS,
  ];
};
const getExcludedCosmeticIds = (fiddle: ParsedGameData): ReadonlySet<CosmeticId> =>
  new Set(cosmeticExclusions(fiddle).map(({ id }) => toCosmeticId(id)));

/** Native acquisition collectors define the encodings; validate before excluded drafts are skipped. */
const validateCosmeticExclusionSources = (
  fiddle: ParsedGameData,
  nativeSources: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  for (const entry of cosmeticExclusions(fiddle)) {
    if (nativeSources.get(toCosmeticId(entry.id)).length > 0) {
      throw new Error(
        `Obsolete reviewed cosmetic exclusion entry now encoded in native acquisition sources: ${entry.id}`,
      );
    }
  }
};

/**
 * Items no table or script gives the player, so the tracker leaves them out. Most are cutscene
 * props the game defines as items so a scene can hand them around; game 1.0.6 moved
 * `harvest_day_pie` among them from the cooked dishes ("Removed an unattainable food item that was
 * accidentally appearing in the Almanac"). Game 1.0.7 added `gold_chest` with the chicken statue
 * rewards but left its recipe and value commented out.
 */
const ITEM_EXCLUSION_ENTRIES: ReviewedEntry<boolean>[] = [
  ...["balors_crate", "harvest_day_pie", "ryis_lumber"].map((id) => ({
    evidence:
      "items/other/misc.toml: cutscene sprite and the description “This shouldn't be in your inventory...”",
    id,
    reason: "Cutscene prop with no player acquisition path",
    value: true,
  })),
  {
    evidence:
      "items/furniture/chicken_statue_rewards.toml: recipe & value commented out; no store, crafting scroll, or reward table lists it",
    id: "gold_chest",
    reason: "Unfinished furniture with no player acquisition path",
    value: true,
  },
];
const ITEM_EXCLUSIONS: ReadonlySet<ItemId> = new Set(
  ITEM_EXCLUSION_ENTRIES.map(({ id }) => toItemId(id)),
);

/**
 * Assembly keeps sources only for extracted items, so a source collected for an excluded item would
 * vanish silently. Fail instead, so the exclusion is re-reviewed once the game gives it a path.
 */
const validateItemExclusionSources = (
  nativeSources: Stateful<SourceAccumulator<"items">>,
): void => {
  for (const { id } of ITEM_EXCLUSION_ENTRIES) {
    if (nativeSources.get(toItemId(id)).length > 0) {
      throw new Error(
        `Obsolete reviewed item exclusion entry now encoded in native acquisition sources: ${id}`,
      );
    }
  }
};

export {
  cosmeticExclusions,
  getExcludedCosmeticIds,
  ITEM_EXCLUSION_ENTRIES,
  ITEM_EXCLUSIONS,
  UNRESOLVED_COSMETIC_EXCLUSIONS,
  validateCosmeticExclusionSources,
  validateItemExclusionSources,
};
