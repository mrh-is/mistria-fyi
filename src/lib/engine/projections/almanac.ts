import { trackerData, trackerIndex } from "#lib/data/index.js";
import { isAlmanacEntryObtainable } from "#lib/engine/applicability.js";
import type { CategoryProgress, ProgressContext } from "#lib/engine/progress.js";
import { isSpoilered } from "#lib/engine/projections/category-projection.js";
import type {
  CategoryProjection,
  CategoryProjectionOptions,
} from "#lib/engine/projections/category-projection.js";
import { addProgress, countShelfRows, shelfFacts } from "#lib/engine/shelves.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import type { Source } from "#lib/types/acquisition.js";
import type { AlmanacCategoryId, AlmanacEntry, Item, ItemId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

interface AlmanacProjectionOptions extends CategoryProjectionOptions {
  readonly hideSpoilered?: boolean;
  readonly matchesEntry?: (entry: AlmanacEntry) => boolean;
  readonly showUnobtainable?: boolean;
}

interface AlmanacRow extends ShelfRow {
  readonly canonicalId: ItemId;
  readonly entry: AlmanacEntry;
  readonly item: Item;
  /** Passes the page's search & the unobtainable filter, whatever the source filters show. */
  readonly matchesSearch: boolean;
  readonly obtainable: boolean;
  readonly sources: readonly Source[];
  readonly spoilered: boolean;
  /** Passes every filter, so the page renders it. */
  readonly visible: boolean;
}

interface AlmanacSection {
  readonly canonicalIds: readonly ItemId[];
  readonly id: AlmanacCategoryId;
  readonly progress: CategoryProgress;
  readonly rows: readonly AlmanacRow[];
  readonly visibleRows: readonly AlmanacRow[];
}

interface AlmanacProjection extends CategoryProjection {
  readonly rows: readonly AlmanacRow[];
  readonly sections: readonly AlmanacSection[];
}

/**
 * One almanac row policy for progress, search and pages. Totals count obtainable entries,
 * independently of spoilers and display filters; showing unobtainable rows reveals them without
 * counting them, in section totals as well. Completed entries remain applicable.
 */
const projectAlmanac = (
  ctx: ProgressContext,
  options: AlmanacProjectionOptions = {},
): AlmanacProjection => {
  const sections = recordEntries(trackerData.almanac).map(([id, category]) => {
    const rows = category.items.map((entry) => almanacRow(entry, ctx, options));
    const applicableRows = rows.filter((row) => row.obtainable);
    return {
      canonicalIds: applicableRows.map((row) => row.canonicalId),
      id,
      progress: countShelfRows(applicableRows),
      rows,
      spoilered: isSpoilered(category.visibility, options.progressionState),
      visibleRows: rows.filter((row) => row.visible),
    };
  });
  const totals = addProgress(sections.map(({ progress }) => progress));
  const visibleSections = sections.filter((section) => !section.spoilered);
  // Some entries occur in several sections. Search addresses each canonical row once;
  // section progress intentionally counts every in-game section membership.
  const rows = [
    ...new Map(
      visibleSections.flatMap((section) => section.rows).map((row) => [row.canonicalId, row]),
    ).values(),
  ];
  return { rows, sections: visibleSections, totals };
};

const almanacRow = (
  entry: AlmanacEntry,
  ctx: ProgressContext,
  options: AlmanacProjectionOptions,
): AlmanacRow => {
  const [canonicalId] = entry.itemIds;
  const item = trackerData.items[canonicalId];
  const sources = trackerIndex.getAggregatedAlmanacSources(canonicalId);
  const completed = ctx.progress.almanac.has(canonicalId);
  const obtainable = isAlmanacEntryObtainable(entry.itemIds, ctx.progress);
  const facts = shelfFacts({ sources, visibility: item.visibility }, ctx, {
    completed,
    showsSource: options.showsSource,
  });
  const spoilered = isSpoilered(item.visibility, options.progressionState);
  const matchesSearch =
    (obtainable || options.showUnobtainable === true) &&
    (options.hideSpoilered !== true || !spoilered) &&
    (options.matchesEntry?.(entry) ?? true);
  return {
    ...facts,
    canonicalId,
    // An unobtainable row can only be revealed; it's never something to do.
    doable: facts.doable && obtainable,
    doableAnywhere: facts.doableAnywhere && obtainable,
    entry,
    item,
    matchesSearch,
    obtainable,
    sources,
    spoilered,
    visible: matchesSearch && facts.shown,
  };
};

export { projectAlmanac };
export type { AlmanacProjection, AlmanacRow };
