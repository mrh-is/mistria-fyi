import { afterEach, describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { recordEntries } from "#lib/utils/record.js";

import { computeSpoileredStoreIds } from "./spoilered-stores.js";

const isHidden = (
  visibility: Parameters<typeof isConditionVisible>[0] | undefined,
  state: Parameters<typeof isConditionVisible>[1],
): boolean => visibility !== undefined && !isConditionVisible(visibility, state);

describe(computeSpoileredStoreIds, () => {
  afterEach(() => {
    userState.resetAll();
  });

  it("spoilers exactly the stores with an unmet visibility condition", () => {
    userState.resetAll();
    const state = userState.progressionState;
    const spoilered = computeSpoileredStoreIds(state);
    const expected = recordEntries(trackerData.stores)
      .filter(([, { visibility }]) => isHidden(visibility, state))
      .map(([id]) => id);

    expect(expected.length).toBeGreaterThan(0);
    expect([...spoilered].toSorted()).toStrictEqual(expected.toSorted());

    const ungated = recordEntries(trackerData.stores)
      .filter(([, store]) => !store.visibility)
      .map(([id]) => id);

    expect(ungated.filter((id) => spoilered.has(id))).toStrictEqual([]);
  });
});
