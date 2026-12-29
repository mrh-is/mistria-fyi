import { trackerData } from "#lib/data/index.js";
import { isSourceVisible } from "#lib/engine/availability.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import type { StoreId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

/** Stores whose visibility condition the player hasn't met, so their names stay spoilered. */
export const computeSpoileredStoreIds = (state: UserProgressionState): Set<StoreId> =>
  new Set(
    recordEntries(trackerData.stores)
      .filter(([id]) => !isSourceVisible({ storeId: id, type: "store" }, state))
      .map(([id]) => id),
  );
