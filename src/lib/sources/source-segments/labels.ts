import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { CutsceneSourceId } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  LocationId,
  MinesBiomeId,
  PerkId,
  Season,
  StoreId,
  VillagerId,
  WaterType,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { formatBiomeName, formatStoreName } from "#lib/utils/en-grammar.js";
import { requireBiome, requireEntry } from "#lib/utils/format.js";

import type { SegmentLookups, Segments } from "./segments.js";
import { SPOILERED, fillMessage, formatAlternatives } from "./segments.js";

const buildBiomeLabel = (biomeId: MinesBiomeId, lookups: SegmentLookups): Segments =>
  inLocale(lookups.locale, () => formatBiomeLabel(biomeId, lookups));

const formatBiomeLabel = (biomeId: MinesBiomeId, lookups: SegmentLookups): Segments => {
  const biome = requireBiome(biomeId, lookups.biomes);

  const condition: VisibilityCondition = { floor: biome.floors.start, type: "mineFloor" };
  const start = String(biome.floors.start);
  const end = String(biome.floors.end);

  return [
    {
      condition,
      spoilered: fillMessage(
        (slot) => `${slot(SPOILERED)} (Mines floors ${slot(SPOILERED)}–${slot(SPOILERED)})`,
      ),
      unspoilered: [
        `${formatBiomeName(biomeId, lookups.biomes, lookups.locale)} (Mines floors ${start}–${end})`,
      ],
    },
  ];
};

const buildPerkLabel = (perkId: PerkId, lookups: SegmentLookups): Segments =>
  inLocale(lookups.locale, () => formatPerkLabel(perkId, lookups));

const formatPerkLabel = (perkId: PerkId, lookups: SegmentLookups): Segments => {
  const perk = requireEntry(lookups.perks, perkId, "perks");

  const skill = requireEntry(lookups.skillNames, perk.skillId, "skillNames");
  const tier = String(perk.tier);
  const level = lookups.perkTierLevels[perk.tier - 1];
  const condition: VisibilityCondition = {
    level,
    skillId: perk.skillId,
    type: "skillLevel",
  };

  return [
    {
      condition,
      spoilered: fillMessage(
        (slot) => /* @wc-include */ `the ${slot(SPOILERED)} perk (${skill} tier ${tier})`,
      ),
      unspoilered: [/* @wc-include */ `the ${perk.name} perk (${skill} tier ${tier})`],
    },
  ];
};

interface DateLabelLocale {
  readonly locale: LocaleCode;
  readonly seasonNames: SegmentLookups["seasonNames"];
}

const formatDateLabel = (
  season: Season,
  day: number,
  { seasonNames, locale }: DateLabelLocale,
): string => inLocale(locale, () => formatDate(season, day, seasonNames));

const formatDate = (
  season: Season,
  day: number,
  seasonNames: SegmentLookups["seasonNames"],
): string => /* @wc-include */ `${seasonNames[season]} ${String(day)}`;

/** Each reviewed cutscene's own wording; the game names none of them. */
const buildCutsceneLabel = (cutsceneId: CutsceneSourceId, lookups: SegmentLookups): string => {
  switch (cutsceneId) {
    case "elsie_dating_tutorial": {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own ID; requireEntry throws if it's missing
      const villager = requireEntry(lookups.villagerNames, "elsie" as VillagerId, "villagerNames");
      return `Receive during ${villager}’s dating tutorial`;
    }
    case "great_bird_0": {
      return "Receive in a cutscene after you marry";
    }
  }
};

const buildLocationList = (
  locationIds: readonly LocationId[] | undefined,
  lookups: SegmentLookups,
): string =>
  formatAlternatives(
    (locationIds ?? []).map((id) => requireEntry(lookups.locationNames, id, "locationNames")),
    lookups.locale,
  );

const buildStoreName = (storeId: StoreId, lookups: SegmentLookups): Segments => {
  const vis = lookups.storeVisibility[storeId];
  const name = formatStoreName(storeId, lookups.stores, lookups.locale);
  if (!vis || vis.type === "always") {
    return [name];
  }
  return [{ condition: vis, unspoilered: [name] }];
};

const buildWaterList = (
  waterTypes: readonly WaterType[] | undefined,
  lookups: SegmentLookups,
): string =>
  formatAlternatives(
    (waterTypes ?? []).map((waterType) =>
      requireEntry(lookups.waterNames, waterType, "waterNames"),
    ),
    lookups.locale,
  );

const monsterName = (monsterId: string, lookups: SegmentLookups): string => {
  if (monsterId === "any") {
    return /* @wc-include */ "any monster";
  }
  return requireEntry(lookups.monsterNames, monsterId, "monsterNames");
};

const plainPerkLabel = (perkId: PerkId, lookups: SegmentLookups): string => {
  const perk = requireEntry(lookups.perks, perkId, "perks");
  const skill = requireEntry(lookups.skillNames, perk.skillId, "skillNames");
  return /* @wc-include */ `the ${perk.name} perk (${skill} tier ${String(perk.tier)})`;
};

export {
  buildBiomeLabel,
  buildCutsceneLabel,
  buildLocationList,
  buildPerkLabel,
  buildStoreName,
  buildWaterList,
  formatBiomeLabel,
  formatDate,
  formatDateLabel,
  formatPerkLabel,
  monsterName,
  plainPerkLabel,
};
