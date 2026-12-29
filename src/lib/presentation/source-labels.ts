import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
import { trackerData } from "#lib/data/index.js";
import { nameCollator } from "#lib/data/names.js";
import { sourceFilterLabel } from "#lib/data/source-filters.js";
import { DAYS_PER_SEASON } from "#lib/engine/game-calendar.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { SourceSection, SourceTypeGroup } from "#lib/presentation/source-groups.js";
import { buildSourceSegments } from "#lib/sources/source-segments.js";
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

/** The name of the place a source belongs to, if it has one. */
const placeName = (source: Source, lookups: SegmentLookups): string | undefined => {
  if ("storeId" in source && source.type !== "festival") {
    return lookups.stores[source.storeId]?.name;
  }
  if ("festivalId" in source) {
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

/** Names come from the same localized tables & gated sentences as acquisition cards. */
const sourceSectionLabel = (
  { source, spoilered }: SourceSection<SourceChecklistRow>,
  lookups: SegmentLookups,
  progression: UserProgressionState,
): { name: string; spoilered: boolean } => {
  if (!source) {
    return { name: sourceTypeLabel("progress", lookups.locale), spoilered: false };
  }
  const name = placeName(source, lookups);
  if (name !== undefined) {
    return { name, spoilered };
  }
  const { hidden, text } = segmentText(buildSourceSegments(source, lookups), progression);
  return { name: text, spoilered: spoilered || hidden };
};

/** Completed sources sort last; festivals & biomes use game order, others localized names. */
const compareSourceSections = (
  left: Readonly<{ name: string; section: SourceSection<SourceChecklistRow> }>,
  right: Readonly<{ name: string; section: SourceSection<SourceChecklistRow> }>,
  locale: LocaleCode,
): number => {
  const leftOrder = sourceGameOrder(left.section);
  const rightOrder = sourceGameOrder(right.section);
  if (leftOrder !== undefined && rightOrder !== undefined && leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }
  return (
    nameCollator(locale).compare(left.name, right.name) ||
    left.section.id.localeCompare(right.section.id)
  );
};

const sourceGameOrder = (section: SourceSection<SourceChecklistRow>): number | undefined => {
  const { source } = section;
  if (source && "festivalId" in source) {
    const { date } = trackerData.festivals[source.festivalId];
    return ["spring", "summer", "fall", "winter"].indexOf(date.season) * DAYS_PER_SEASON + date.day;
  }
  if (source && "biomeId" in source && source.biomeId !== undefined) {
    return trackerData.mines.biomes.findIndex(({ id }) => id === source.biomeId);
  }
  return undefined;
};

export { compareSourceSections, sourceSectionLabel, sourceTypeLabel };
