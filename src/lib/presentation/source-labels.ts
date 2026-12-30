import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import { sourceFilterLabel } from "#lib/data/source-filters.js";
import { birthdayOffset } from "#lib/engine/villager-roster.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { SourceSection, SourceTypeGroup } from "#lib/presentation/source-groups.js";
import { buildCraftingStationLabel, buildSourceSegments } from "#lib/sources/source-segments.js";
import type { SegmentLookups, SourceSegment } from "#lib/sources/source-segments/segments.js";
import type { Source } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";

const sourceTypeLabel = (group: SourceTypeGroup, locale: LocaleCode): string =>
  inLocale(locale, () => formatSourceTypeLabel(group, locale));

const formatSourceTypeLabel = (group: SourceTypeGroup, locale: LocaleCode): string => {
  if (group === "quests") {
    return "Quests";
  }
  if (group === "gifts") {
    return "Spouse gifts";
  }
  if (group === "monsters") {
    return "Monsters";
  }
  if (group === "progress") {
    return /* @wc-context: everything progress */ "Progress";
  }
  return sourceFilterLabel(group, locale);
};

/** The place named by a source, using its first location or water type when it has several. */
const sourcePlaceName = (source: Source, lookups: SegmentLookups): string | undefined => {
  if (source.type === "recipe") {
    return buildCraftingStationLabel(source.recipeId, lookups);
  }
  if (source.type === "station") {
    return lookups.stationNames[source.stationId];
  }
  if (source.type === "secret_chest") {
    return lookups.locationNames[source.locationId];
  }
  if (source.type === "museum_donation") {
    return lookups.museumWingNames[source.wingId];
  }
  return dropPlaceName(source, lookups) ?? placeName(source, lookups);
};

/** The animal a product comes from, or the place a date's inspiration drops. */
const dropPlaceName = (source: Source, lookups: SegmentLookups): string | undefined => {
  if (source.type === "animal_product" && source.animalId !== undefined) {
    return lookups.animalNames[source.animalId];
  }
  return source.type === "date_inspiration_drop" && "locationId" in source
    ? lookups.locationNames[source.locationId]
    : undefined;
};

/** The name of the place a source belongs to, if it has one. */
const placeName = (source: Source, lookups: SegmentLookups): string | undefined => {
  if ("storeId" in source && source.type !== "festival") {
    return lookups.stores[source.storeId]?.name;
  }
  // A letter dated by a festival comes in the mail, not from the festival.
  if ("festivalId" in source && source.type !== "reach_day") {
    return lookups.festivals[source.festivalId]?.name;
  }
  if ("biomeId" in source && source.biomeId !== undefined) {
    return lookups.biomes.find(({ id }) => id === source.biomeId)?.name;
  }
  if ("locationIds" in source && source.locationIds) {
    return lookups.locationNames[source.locationIds[0]];
  }
  return "waterTypes" in source && source.waterTypes
    ? lookups.waterNames[source.waterTypes[0]]
    : giverName(source, lookups);
};

/** The name of the monster, quest, or villager a source comes from. */
const giverName = (source: Source, lookups: SegmentLookups): string | undefined => {
  if ("monsterId" in source) {
    return lookups.monsterNames[source.monsterId];
  }
  if (source.type === "quest") {
    return lookups.questNames[source.questId];
  }
  return source.type === "spouseGift" || source.type === "proposal"
    ? lookups.villagerNames[source.villagerId]
    : undefined;
};

/** The segments as text, leaving out what the player hasn't reached. */
const segmentText = (
  segments: readonly SourceSegment[],
  progression: UserProgressionState,
): { hidden: boolean; text: string } => {
  const parts = segments.map((segment) => {
    if (typeof segment === "string") {
      return { hidden: false, text: segment };
    }
    if (!("condition" in segment)) {
      return { hidden: true, text: "" };
    }
    const inner = segmentText(segment.unspoilered, progression);
    const isVisible = isConditionVisible(segment.condition, progression);
    return { hidden: inner.hidden || !isVisible, text: inner.text };
  });
  return {
    hidden: parts.some(({ hidden }) => hidden),
    text: parts.map(({ text }) => text).join(""),
  };
};

const unsourcedLabel = (
  { group, questGiver }: SourceSection<SourceChecklistRow>,
  locale: LocaleCode,
  progression: UserProgressionState,
): { name: string; spoilered: boolean } => {
  if (questGiver !== undefined && questGiver !== "none") {
    return {
      name: getName("villagers", questGiver, locale),
      spoilered: !progression.knownVillagers.has(questGiver),
    };
  }
  return {
    name: sourceTypeLabel(group === "quests" ? "quests" : "progress", locale),
    spoilered: false,
  };
};

/** Names come from the same localized tables & gated sentences as acquisition cards. */
const sourceSectionLabel = (
  section: SourceSection<SourceChecklistRow>,
  lookups: SegmentLookups,
  progression: UserProgressionState,
): { name: string; spoilered: boolean } => {
  const { source, spoilered } = section;
  if (!source) {
    return unsourcedLabel(section, lookups.locale, progression);
  }
  const name =
    source.type === "recipe"
      ? buildCraftingStationLabel(source.recipeId, lookups)
      : placeName(source, lookups);
  if (name !== undefined) {
    return { name, spoilered };
  }
  const { hidden, text } = segmentText(buildSourceSegments(source, lookups), progression);
  return { name: text, spoilered: spoilered || hidden };
};

interface SourceOrder {
  readonly locale: LocaleCode;
  /** Festivals count forward from this day; without one, from the start of the year. */
  readonly today?: Pick<WorldDay, "day" | "season">;
}

/** Upcoming festivals and mine depths use game order. Other places use localized names. */
const compareSourceSections = (
  left: Readonly<{ name: string; section: SourceSection<SourceChecklistRow> }>,
  right: Readonly<{ name: string; section: SourceSection<SourceChecklistRow> }>,
  { locale, today }: SourceOrder,
): number => {
  const leftOrder = sourceGameOrder(left.section, today);
  const rightOrder = sourceGameOrder(right.section, today);
  if (leftOrder !== undefined && rightOrder !== undefined && leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }
  return (
    nameCollator(locale).compare(left.name, right.name) ||
    left.section.id.localeCompare(right.section.id)
  );
};

const sourceGameOrder = (
  { source }: SourceSection<SourceChecklistRow>,
  today: SourceOrder["today"],
): number | undefined => {
  if (source && "festivalId" in source) {
    const { date } = trackerData.festivals[source.festivalId];
    return birthdayOffset(date, { day: today?.day ?? 1, season: today?.season ?? "spring" });
  }
  if (source && "biomeId" in source && source.biomeId !== undefined) {
    return trackerData.mines.biomes.findIndex(({ id }) => id === source.biomeId);
  }
  return undefined;
};

export { compareSourceSections, sourcePlaceName, sourceSectionLabel, sourceTypeLabel };
