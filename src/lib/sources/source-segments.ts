import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { Source } from "#lib/types/acquisition.js";
import { requireEntry } from "#lib/utils/format.js";

import { CRAFTING_STATION_LABELS } from "./source-segments/fixed-labels.js";
import type { SegmentLookups, Segments } from "./source-segments/segments.js";
import type { SourceByType } from "./source-segments/source-formatters.js";
import { SOURCE_FORMATTERS } from "./source-segments/source-formatters.js";

const formatSource = <Type extends keyof SourceByType>(
  type: Type,
  source: SourceByType[Type],
  lookups: SegmentLookups,
): Segments => SOURCE_FORMATTERS[type](source, lookups);

const buildSourceSegments = (source: Source, lookups: SegmentLookups): Segments =>
  inLocale(lookups.locale, () => formatSource(source.type, source, lookups));

const buildCraftingStationLabel = (
  recipeId: keyof SegmentLookups["recipeStations"],
  lookups: SegmentLookups,
): string => {
  const stationId = requireEntry(lookups.recipeStations, recipeId, "recipeStations");
  return inLocale(lookups.locale, CRAFTING_STATION_LABELS[stationId]);
};

export { buildCraftingStationLabel, buildSourceSegments };
