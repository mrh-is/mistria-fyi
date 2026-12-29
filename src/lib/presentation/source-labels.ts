import type { SourceChecklistRow } from "#lib/controllers/source-checklist.js";
import { trackerData } from "#lib/data/index.js";
import { nameCollator } from "#lib/data/names.js";
import { sourceFilterLabel } from "#lib/data/source-filters.js";
import { DAYS_PER_SEASON } from "#lib/engine/game-calendar.js";
import { isConditionVisible } from "#lib/engine/visibility.js";
import type { UserProgressionState } from "#lib/engine/visibility.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { SourceSection, SourceTypeGroup } from "#lib/presentation/source-groups.js";
import { buildSourceSegments } from "#lib/sources/source-segments.js";
import type { SegmentLookups, SourceSegment } from "#lib/sources/source-segments.js";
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

/** Names come from the same localized tables & gated sentences as acquisition cards. */
const sourceSectionLabel = (
  section: SourceSection<SourceChecklistRow>,
  lookups: SegmentLookups,
  progression: UserProgressionState,
): { name: string; spoilered: boolean } => {
  const { source } = section;
  if (!source) {
    return { name: sourceTypeLabel("progress", lookups.locale), spoilered: false };
  }
  let name: string | undefined;
  if ("storeId" in source && source.type !== "festival") {
    name = lookups.stores[source.storeId]?.name;
  } else if ("festivalId" in source) {
    name = lookups.festivals[source.festivalId]?.name;
  } else if ("biomeId" in source && source.biomeId !== undefined) {
    name = lookups.biomes.find(({ id }) => id === source.biomeId)?.name;
  } else if ("locationIds" in source && source.locationIds) {
    name = lookups.locationNames[source.locationIds[0]];
  } else if ("waterTypes" in source && source.waterTypes) {
    name = lookups.waterNames[source.waterTypes[0]];
  } else if ("monsterId" in source) {
    name = lookups.monsterNames[source.monsterId];
  } else if (source.type === "quest") {
    name = lookups.questNames[source.questId];
  } else if (source.type === "spouseGift" || source.type === "proposal") {
    name = lookups.villagerNames[source.villagerId];
  }
  if (name !== undefined) {
    return { name, spoilered: section.spoilered };
  }

  let { spoilered } = section;
  const text = (segments: SourceSegment[]): string =>
    segments
      .map((segment) => {
        if (typeof segment === "string") {
          return segment;
        }
        if ("condition" in segment) {
          if (!isConditionVisible(segment.condition, progression)) {
            spoilered = true;
          }
          return text(segment.unspoilered);
        }
        spoilered = true;
        return "";
      })
      .join("");
  const label = text(buildSourceSegments(source, lookups));
  return {
    name: label,
    spoilered,
  };
};

/** Completed sources sort last; festivals & biomes use game order, others localized names. */
const compareSourceSections = (
  left: { name: string; section: SourceSection<SourceChecklistRow> },
  right: { name: string; section: SourceSection<SourceChecklistRow> },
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
