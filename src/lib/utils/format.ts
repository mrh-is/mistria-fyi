import { localeManifest } from "#lib/data/locale-manifest.js";
import { getName } from "#lib/data/names.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  MinesBiome,
  MinesBiomeId,
  PerkId,
  QuestType,
  Season,
  SkillId,
  StoreId,
  StoreUpgradeAction,
  TrackerData,
  TreasureChestTierId,
  Weather,
} from "#lib/types/tracker-data.js";
import { FULL_PERCENT, HOURS_PER_DAY, MS_PER_HOUR } from "#lib/utils/units.js";

const SEASON_LABEL_ABBR: Record<Season, () => string> = {
  fall: () => /* @wc-include */ "FAL",
  spring: () => /* @wc-include */ "SPR",
  summer: () => /* @wc-include */ "SUM",
  winter: () => /* @wc-include */ "WIN",
};

/** Season-specific weather display names */
const WEATHER_LABEL_BY_SEASON: Record<Season, Partial<Record<Weather, () => string>>> = {
  fall: {},
  spring: {},
  summer: {},
  winter: {
    heavy_inclement: () => "Blizzard",
    inclement: () => "Snow",
  },
};

const WEATHER_LABEL: Record<Weather, () => string> = {
  calm: () => "Sun",
  heavy_inclement: () => "Storm",
  inclement: () => "Rain",
  special: () => "Breeze",
};

type NameLookup<Value> = Readonly<Partial<Record<keyof Value, string>>>;

type BaseSegmentLookups = {
  readonly biomes: readonly ({ readonly name: string } & MinesBiome)[];
  readonly festivals: Readonly<
    Partial<
      Record<
        string,
        { readonly date: { readonly day: number; readonly season: Season }; readonly name: string }
      >
    >
  >;
  readonly itemNames: NameLookup<TrackerData["items"]>;
  readonly perks: Readonly<
    Partial<
      Record<PerkId, { readonly name: string; readonly skillId: SkillId; readonly tier: number }>
    >
  >;
  readonly questNames: NameLookup<TrackerData["quests"][QuestType]>;
  readonly recipeNames: NameLookup<TrackerData["recipes"]>;
  readonly skillNames: NameLookup<TrackerData["skills"]>;
  readonly spoileredStoreIds?: ReadonlySet<StoreId>;
  readonly stores: Readonly<
    Partial<Record<StoreId, { readonly name: string; readonly upgradeAction?: StoreUpgradeAction }>>
  >;
  readonly treasureChestTiers: Readonly<
    Partial<Record<TreasureChestTierId, { readonly name: string }>>
  >;
} & Pick<TrackerData, "perkTierLevels">;

/** The named biome; like {@link requireEntry}, a missing biome is a data bug and throws. */
const requireBiome = <Biome extends { id: MinesBiomeId }>(
  biomeId: MinesBiomeId,
  biomes: readonly Biome[],
): Biome => {
  const biome = biomes.find((candidate) => candidate.id === biomeId);
  if (!biome) {
    throw new Error(`No biome for id "${biomeId}"`);
  }
  return biome;
};

/**
 * An entry from a name lookup table. Every table is built from a key-complete name chunk or an
 * interim message table (see `getName`), so a missing entry is a data bug and throws rather than
 * rendering an untranslated ID.
 */
const requireEntry = <Key extends string, Value>(
  table: Readonly<Partial<Record<Key, Value>>>,
  id: Key,
  tableName: string,
): Value => {
  const entry = table[id];
  if (entry === undefined) {
    throw new Error(`No "${tableName}" entry for id "${id}"`);
  }
  return entry;
};

/** The game's own season name, from the `ui` chunk the root layout awaits. */
const seasonLabel = (season: Season, locale: LocaleCode): string => getName("ui", season, locale);

const LOCALE_ENTRIES_BY_TAG = new Map(localeManifest.map((entry) => [entry.tag, entry]));

/**
 * Composes a descriptor and a base name into one phrase using the active locale's word order and
 * spacing (e.g. an animal name + a cosmetic name: "Golden Retriever Crown" in English, where the
 * descriptor leads; some locales put it last instead).
 */
const composeDescriptorName = (descriptor: string, base: string, locale: LocaleCode): string => {
  const infusion = LOCALE_ENTRIES_BY_TAG.get(locale)?.infusion;
  if (!infusion || infusion.order === /* @wc-ignore */ "Adjective") {
    return `${descriptor}${infusion?.space ?? " "}${base}`;
  }
  return `${base}${infusion.space}${descriptor}`;
};

/** Formats a plain integer (e.g. a completion count) with the active locale's grouping. */
const formatNumber = (value: number, locale: LocaleCode): string =>
  new Intl.NumberFormat(locale).format(value);

/** Formats a 0–100 whole-number percentage with the active locale's symbol and spacing. */
const formatPercent = (value: number, locale: LocaleCode): string =>
  new Intl.NumberFormat(locale, { style: "percent" }).format(value / FULL_PERCENT);

/** {@link formatPercent} in pieces, so a page can style the sign wherever the locale puts it. */
const formatPercentParts = (value: number, locale: LocaleCode): Intl.NumberFormatPart[] =>
  new Intl.NumberFormat(locale, { style: "percent" }).formatToParts(value / FULL_PERCENT);

const seasonLabelAbbr = (season: Season): string => SEASON_LABEL_ABBR[season]();

/**
 * An hour range in the locale's own clock convention ("6:00 PM–2:00 AM", "18:00–2:00"). Game hours
 * run past midnight (26 is 2 AM the next day), so each end wraps onto a 24-hour clock. The ends are
 * formatted separately because `formatRange` rejects an end before its start on older engines.
 * Minutes stay in: several locales render a bare hour as a bare number.
 */
const timeRangeLabel = (hours: readonly [number, number], locale: LocaleCode): string => {
  const format = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
  const at = (hour: number) => format.format((hour % HOURS_PER_DAY) * MS_PER_HOUR);
  return `${at(hours[0])}–${at(hours[1])}`;
};

const weatherLabel = (weather: Weather, season?: Season): string => {
  if (season) {
    return (WEATHER_LABEL_BY_SEASON[season][weather] ?? WEATHER_LABEL[weather])();
  }
  return WEATHER_LABEL[weather]();
};

export {
  composeDescriptorName,
  formatNumber,
  formatPercent,
  formatPercentParts,
  requireBiome,
  requireEntry,
  seasonLabel,
  seasonLabelAbbr,
  timeRangeLabel,
  weatherLabel,
};
export type { BaseSegmentLookups, NameLookup };
