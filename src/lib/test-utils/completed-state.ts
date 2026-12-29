import { trackerData } from "#lib/data/index.js";
import { createDefaultProgress } from "#lib/engine/progress-fields.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

/**
 * An empty `ProgressState`, shaped like a fresh store's: every animal has its (empty) variant &
 * cosmetic sets. Pass overrides for the fields a test cares about.
 */
export const makeCompletedState = (
  overrides: Partial<ProgressState> = {},
): Mutable<ProgressState> =>
  ({
    ...createDefaultProgress(Set, recordKeys(trackerData.animals)),
    ...overrides,
  }) as Mutable<ProgressState>;
