import type { ShowsSource } from "#lib/engine/availability.js";
import type { CategoryProgress } from "#lib/engine/progress.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

/**
 * What every category projection returns: its rows in a category-specific shape, plus the progress
 * totals those rows add up to. Progress, search, & pages read the same projection, so they can't
 * disagree about which rows exist or count.
 */
interface CategoryProjection {
  readonly totals: CategoryProgress;
}

/** Options every projection accepts. Categories may accept more, such as the almanac's filters. */
interface CategoryProjectionOptions {
  /** Omit gated sections from the category ledger header, even after a local reveal. */
  readonly excludeSpoileredSections?: boolean;
  /** Flags rows whose visibility condition is unmet; omitted, no row is spoilered. */
  readonly progressionState?: UserProgressionState;
  /** A page's source type filters; omitted, every source shows. */
  readonly showsSource?: ShowsSource;
}

/** A row tracked as one completion step. */
interface ChecklistRow extends ShelfRow {
  readonly spoilered: boolean;
}

/** Whether an entity's visibility condition hides it from the given progression. */
const isSpoilered = (
  visibility: undefined | VisibilityCondition,
  progressionState: undefined | UserProgressionState,
): boolean => progressionState !== undefined && !isConditionVisible(visibility, progressionState);

export { isSpoilered };
export type { CategoryProjection, CategoryProjectionOptions, ChecklistRow };
