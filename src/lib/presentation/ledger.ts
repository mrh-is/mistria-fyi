import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import type { SourceFilterId } from "#lib/data/source-filters.js";
import { hasSelectiveSeasonCondition } from "#lib/engine/availability-condition.js";
import { getSourceDisclosure, isSourceDoable } from "#lib/engine/availability.js";
import type { DayContext } from "#lib/engine/availability.js";
import type { Shelf } from "#lib/engine/shelves.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import { isWeatherInSeason } from "#lib/engine/world-state.js";
import type { SourceGroupRow, SourceSection } from "#lib/presentation/source-groups.js";
import type { SourceSegment } from "#lib/sources/source-segments/segments.js";
import type { Source } from "#lib/types/acquisition.js";
import type { Season } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

const sourceFamilies = new Map(
  SOURCE_FILTERS.flatMap(({ id, types }) => types.map((type) => [type, id] as const)),
);

const ledgerSourceFamily = (source: Source): SourceFilterId | undefined =>
  sourceFamilies.get(source.type);

type LedgerColumn = "bundle" | "price" | "wing" | SourceFilterId;

const ledgerColumnFamily = (column: LedgerColumn): SourceFilterId => {
  if (column === "wing") {
    return "museum";
  }
  if (column === "bundle") {
    return "stores";
  }
  if (column === "price") {
    return "offerings";
  }
  return column;
};

const ledgerColumn = (source: Source, details: boolean): LedgerColumn | undefined => {
  if (details) {
    if (source.type === "museum_donation") {
      return "wing";
    }
    if (source.type === "scroll_bundle") {
      return "bundle";
    }
    if ("cost" in source) {
      return "price";
    }
  }
  return ledgerSourceFamily(source);
};

/** Prefer the first named source available today, with an ordered fallback for waiting rows. */
const ledgerFirstPlace = (
  sources: readonly Source[],
  available: (source: Source) => boolean,
  place: (source: Source) => string | undefined,
): { name: string; source: Source } | undefined => {
  let first: { name: string; source: Source } | undefined;
  for (const source of sources) {
    const name = place(source);
    if (name !== undefined && name !== "") {
      if (available(source)) {
        return { name, source };
      }
      first ??= { name, source };
    }
  }
  return first;
};

interface SeasonalSource {
  readonly seasons: readonly Season[];
  readonly source: Source;
}

interface LedgerPlacement {
  readonly allSources: readonly Source[];
  readonly completed: boolean;
  readonly doable: boolean;
  readonly hiddenCount: number;
  readonly readySources: readonly Source[];
  readonly seasonalSources: readonly SeasonalSource[];
  readonly sources: readonly Source[];
  readonly spoilered: boolean;
  readonly visibleSources: readonly Source[];
}

interface PlacementState {
  /** Every source the row's details list, when they reach past the ones that place it here. */
  readonly allSources?: readonly Source[];
  readonly completed: boolean;
  readonly doable: boolean;
  readonly spoilered: boolean;
}

const seasonsOfYear: readonly Season[] = ["spring", "summer", "fall", "winter"];

/** The other seasons a source opens in, for one that depends on the season. */
const otherSeasons = (source: Source, day: DayContext): Season[] => {
  const condition = "availability" in source ? source.availability : undefined;
  if (!condition || !hasSelectiveSeasonCondition(condition)) {
    return [];
  }
  return seasonsOfYear.filter((season) => {
    if (season === day.worldState.season) {
      return false;
    }
    const weather = isWeatherInSeason(day.worldState.weather, season)
      ? day.worldState.weather
      : "calm";
    return isSourceDoable(source, { ...day, worldState: { season, weather } });
  });
};

const ledgerPlacement = (
  sources: readonly Source[],
  day: DayContext,
  { allSources = sources, completed, doable, spoilered }: PlacementState,
): LedgerPlacement => {
  const { hiddenCount, visibleSources } = spoilered
    ? { hiddenCount: 0, visibleSources: [] }
    : getSourceDisclosure(allSources, day.progressionState);
  const readySources = doable ? sources.filter((source) => isSourceDoable(source, day)) : [];
  const waiting =
    completed || spoilered ? [] : sources.filter((source) => !readySources.includes(source));
  return {
    allSources,
    completed,
    doable,
    hiddenCount,
    readySources,
    seasonalSources: waiting
      .map((source) => ({ seasons: otherSeasons(source, day), source }))
      .filter(({ seasons }) => seasons.length > 0),
    sources,
    spoilered,
    visibleSources,
  };
};

/**
 * A source's sentence as plain text for a timetable cell, or `undefined` when any part of it is
 * still behind a spoiler. The cell can't offer a reveal, so the row's details keep that job.
 */
const ledgerCellText = (
  segments: readonly SourceSegment[],
  isVisible: (condition: VisibilityCondition) => boolean,
): string | undefined => {
  let text = "";
  for (const segment of segments) {
    if (typeof segment === "string") {
      text += segment;
    } else if ("condition" in segment && isVisible(segment.condition)) {
      const inner = ledgerCellText(segment.unspoilered, isVisible);
      if (inner === undefined) {
        return undefined;
      }
      text += inner;
    } else {
      return undefined;
    }
  }
  return text;
};

const ledgerShelf = (row: LedgerPlacement, showsSource: (source: Source) => boolean): Shelf => {
  if (row.completed) {
    return "completed";
  }
  if (row.doable && (row.sources.length === 0 || row.readySources.some(showsSource))) {
    return "todo";
  }
  return "notNow";
};

interface ShelfOptions {
  /** Gather spoilered rows at their shelf's foot, so an alphabetical slot can't hint at a name. */
  readonly coverLast: boolean;
  readonly showsSource: (source: Source) => boolean;
}

const groupByShelf = <Row extends LedgerPlacement>(
  rows: readonly Row[],
  { coverLast, showsSource }: ShelfOptions,
): Record<Shelf, readonly Row[]> => {
  const ordered = coverLast
    ? [...rows.filter((row) => !row.spoilered), ...rows.filter((row) => row.spoilered)]
    : rows;
  const shelves = new Map(ordered.map((row) => [row, ledgerShelf(row, showsSource)]));
  const onShelf = (shelf: Shelf): Row[] => ordered.filter((row) => shelves.get(row) === shelf);
  return { completed: onShelf("completed"), notNow: onShelf("notNow"), todo: onShelf("todo") };
};

const sourceLedgerPlacement = <Row extends SourceGroupRow>(
  { doable, entry, sources }: Readonly<SourceSection<Row>["rows"][number]>,
  day: DayContext,
): LedgerPlacement =>
  ledgerPlacement(sources, day, {
    allSources: entry.sources,
    completed: entry.completed,
    doable: doable && entry.obtainable,
    spoilered:
      entry.spoilered === true || !isConditionVisible(entry.visibility, day.progressionState),
  });

export {
  groupByShelf,
  ledgerCellText,
  ledgerColumn,
  ledgerColumnFamily,
  ledgerFirstPlace,
  ledgerPlacement,
  ledgerShelf,
  ledgerSourceFamily,
  sourceLedgerPlacement,
};
export type { LedgerColumn, LedgerPlacement };
