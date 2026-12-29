import { trackerData } from "#lib/data/index.js";
import { isItemObtainable } from "#lib/engine/applicability.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { isSpoilered } from "#lib/engine/projections/category-projection.js";
import type {
  CategoryProjection,
  CategoryProjectionOptions,
} from "#lib/engine/projections/category-projection.js";
import { countShelfRows, shelfFacts } from "#lib/engine/shelves.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import type { ItemId, MuseumWingId, MuseumWingSetId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

interface MuseumRow extends ShelfRow {
  readonly id: ItemId;
  /** Unobtainable items, such as a declined spouse's gifts, don't count; donated ones always do. */
  readonly obtainable: boolean;
  readonly setId: MuseumWingSetId;
  readonly spoilered: boolean;
  readonly wingId: MuseumWingId;
}

interface MuseumProjection extends CategoryProjection {
  /** One row per set membership, in wing & set order. */
  readonly rows: readonly MuseumRow[];
}

/** Museum rows use raw item IDs; their completion is the museum's own, independent of the almanac. */
const projectMuseum = (
  ctx: ProgressContext,
  options: CategoryProjectionOptions = {},
): MuseumProjection => {
  const rows: MuseumRow[] = [];
  for (const [wingId, wing] of recordEntries(trackerData.museum)) {
    for (const [setId, set] of recordEntries(wing.sets)) {
      for (const id of set.items) {
        const item = trackerData.items[id];
        const facts = shelfFacts(item, ctx, {
          completed: ctx.progress.museum.has(id),
          showsSource: options.showsSource,
        });
        const obtainable = isItemObtainable(id, ctx.progress);
        rows.push({
          ...facts,
          doable: facts.doable && obtainable,
          doableAnywhere: facts.doableAnywhere && obtainable,
          id,
          obtainable,
          setId,
          spoilered: isSpoilered(item.visibility, options.progressionState),
          wingId,
        });
      }
    }
  }
  const totals = countShelfRows(rows.filter((row) => row.obtainable));
  return { rows, totals };
};

export { projectMuseum };
export type { MuseumProjection, MuseumRow };
