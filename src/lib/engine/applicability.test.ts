import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { ItemId, Source, VillagerId } from "#lib/types/tracker-data.js";
import { recordValues } from "#lib/utils/record.js";

import { isAlmanacEntryObtainable, isItemObtainable } from "./applicability.js";

// ─── Helpers ───────────────────────────────────────────────────────

const findItemWithSource = (sourceType: string): { itemId: ItemId; villagerId: VillagerId } => {
  for (const [itemId, item] of Object.entries(trackerData.items)) {
    for (const source of item.sources) {
      if (source.type === sourceType && "villagerId" in source) {
        return { itemId: itemId as ItemId, villagerId: source.villagerId };
      }
    }
  }
  throw new Error(`Missing ${sourceType} source`);
};

const otherDateableVillager = (villagerId: VillagerId): VillagerId => {
  const other = Object.entries(trackerData.villagers).find(
    ([id, villager]) => villager.dateable === true && id !== villagerId,
  );
  return requireFixture(other, "Missing other dateable Villager")[0] as VillagerId;
};

const isMarriageExclusive = (source: Source): boolean =>
  source.type === "proposal" || source.type === "spouseGift";

const nonMarriageItemId = (): ItemId => {
  const match = Object.entries(trackerData.items).find(
    ([, item]) => !item.sources.some(isMarriageExclusive),
  );
  return requireFixture(match, "Missing item with no marriage-exclusive sources")[0] as ItemId;
};

// ─── isItemObtainable ─────────────────────────────────────────────

describe(isItemObtainable, () => {
  it.each(["proposed", "married"] as const)(
    "suppresses another villager's proposal with a %s partner even when dating continues",
    (relationship) => {
      const proposalItem = findItemWithSource("proposal");
      const other = otherDateableVillager(proposalItem.villagerId);
      const completed = makeCompletedState({
        breakUpsDisabled: true,
        villagerRelationships: { [other]: relationship, [proposalItem.villagerId]: "romantic" },
      });

      expect(isItemObtainable(proposalItem.itemId, completed)).toBe(false);
    },
  );

  it("returns true for items with no marriage-exclusive sources", () => {
    const itemId = nonMarriageItemId();

    expect(isItemObtainable(itemId, makeCompletedState())).toBe(true);
  });

  it("returns true for already-completed items regardless of relationship", () => {
    const proposalItem = findItemWithSource("proposal");
    const completed = makeCompletedState({
      almanac: new Set([proposalItem.itemId]),
      villagerRelationships: { [proposalItem.villagerId]: "platonic" },
    });

    expect(isItemObtainable(proposalItem.itemId, completed)).toBe(true);
  });

  it("suppresses proposal items when the Villager is platonic", () => {
    const proposalItem = findItemWithSource("proposal");
    const completed = makeCompletedState({
      villagerRelationships: { [proposalItem.villagerId]: "platonic" },
    });

    expect(isItemObtainable(proposalItem.itemId, completed)).toBe(false);
  });

  it("shows proposal items when the Villager relationship is undecided", () => {
    const proposalItem = findItemWithSource("proposal");

    expect(isItemObtainable(proposalItem.itemId, makeCompletedState())).toBe(true);
  });

  it("suppresses spouse gifts when married to a different Villager", () => {
    const spouseItem = findItemWithSource("spouseGift");
    const otherVillager = otherDateableVillager(spouseItem.villagerId);

    const completed = makeCompletedState({
      villagerRelationships: {
        [otherVillager]: "married",
        [spouseItem.villagerId]: "platonic",
      },
    });

    expect(isItemObtainable(spouseItem.itemId, completed)).toBe(false);
  });

  it("shows spouse gifts when married to the matching Villager", () => {
    const spouseItem = findItemWithSource("spouseGift");
    const completed = makeCompletedState({
      villagerRelationships: { [spouseItem.villagerId]: "married" },
    });

    expect(isItemObtainable(spouseItem.itemId, completed)).toBe(true);
  });
});

// ─── isAlmanacEntryObtainable ───────────────────────────────────

describe(isAlmanacEntryObtainable, () => {
  it("returns true when any member of the colorway group is completed", () => {
    const colorwayEntry = recordValues(trackerData.almanac)
      .flatMap(({ items }) => items)
      .find((entry) => entry.itemIds.length > 1);
    const { itemIds } = requireFixture(colorwayEntry, "Missing colorway group");

    const completed = makeCompletedState({ almanac: new Set([itemIds[0]]) });

    expect(isAlmanacEntryObtainable(itemIds, completed)).toBe(true);
  });

  it("delegates to isItemObtainable when no member is completed", () => {
    const itemId = nonMarriageItemId();

    expect(isAlmanacEntryObtainable([itemId], makeCompletedState())).toBe(true);
  });
});
