import { trackerData } from "#lib/data/index.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { isSpoilered } from "#lib/engine/projections/category-projection.js";
import type {
  CategoryProjection,
  CategoryProjectionOptions,
  ChecklistRow,
} from "#lib/engine/projections/category-projection.js";
import { countShelfRows, shelfFacts } from "#lib/engine/shelves.js";
import type { CosmeticId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

interface CosmeticRow extends ChecklistRow {
  readonly id: CosmeticId;
}

interface CosmeticsProjection extends CategoryProjection {
  readonly rows: readonly CosmeticRow[];
}

/** Every cosmetic is one step. */
const projectCosmetics = (
  ctx: ProgressContext,
  options: CategoryProjectionOptions = {},
): CosmeticsProjection => {
  const rows = recordEntries(trackerData.cosmetics).map(([id, cosmetic]): CosmeticRow =>
    Object.assign(
      shelfFacts(cosmetic, ctx, {
        completed: ctx.progress.cosmetics.has(id),
        showsSource: options.showsSource,
      }),
      {
        id,
        spoilered: isSpoilered(cosmetic.visibility, options.progressionState),
      },
    ),
  );
  return { rows, totals: countShelfRows(rows) };
};

export { projectCosmetics };
export type { CosmeticRow, CosmeticsProjection };
