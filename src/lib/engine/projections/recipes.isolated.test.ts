import { describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { recipePlacements } from "#lib/engine/projections/recipes.js";
import { searchRecipes } from "#lib/engine/search-providers.js";
import { deriveProgressionState } from "#lib/engine/visibility.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import type { TrackerData } from "#lib/types/tracker-data.js";

// A semantic fixture: two products share a recipe, a colorway has a different recipe, one
// recipe spans categories, & a valid product is absent from the almanac. Expectations below
// are literal outcomes, independent of recipeForItem & recipePlacements.
vi.mock(import("#lib/data/index.js"), async (importOriginal) => {
  const original = await importOriginal();
  const fixture = {
    almanac: {
      fish: { items: [{ itemIds: ["first", "colorway"] }, { itemIds: ["second"] }] },
      forageables: { items: [{ itemIds: ["uncraftable"] }] },
      materials: { items: [{ itemIds: ["second"] }, { itemIds: ["other"] }] },
    },
    items: {
      absent: { sources: [{ recipeId: "unlisted", type: "recipe" }] },
      colorway: { sources: [{ recipeId: "unlisted", type: "recipe" }] },
      first: { sources: [{ type: "forage" }, { recipeId: "shared", type: "recipe" }] },
      other: { sources: [{ recipeId: "other", type: "recipe" }] },
      second: { sources: [{ recipeId: "shared", type: "recipe" }] },
      uncraftable: { sources: [] },
    },
    recipes: { other: { sources: [] }, shared: { sources: [] }, unlisted: { sources: [] } },
  };
  return {
    ...original,
    trackerData: { ...original.trackerData, ...fixture } as unknown as TrackerData,
  };
});

vi.mock(import("#lib/data/names.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  getName: (_chunk: string, id: string) => id,
}));

describe("recipe placement semantic fixture", () => {
  it("selects canonical products, deduplicates within categories, & omits empty categories", () => {
    expect(recipePlacements()).toStrictEqual([
      { categoryId: "fish", recipes: [{ itemId: "first", recipeId: "shared" }] },
      {
        categoryId: "materials",
        recipes: [
          { itemId: "second", recipeId: "shared" },
          { itemId: "other", recipeId: "other" },
        ],
      },
    ]);
  });

  it("search pictures the first placement across categories & leaves unlisted recipes unpictured", () => {
    const progress = makeCompletedState();
    const progressionState = deriveProgressionState(progress, trackerData, true);
    const candidates = [
      ...searchRecipes({
        locale: "en",
        progressionState,
        projectionContext: {
          progress,
          progressionState,
          worldState: { season: "spring", weather: "calm" },
        },
      }),
    ];

    expect(
      candidates.map((candidate) => {
        const { id, sprite } = candidate.result();
        return { id, sprite };
      }),
    ).toStrictEqual([
      { id: "other", sprite: "other" },
      { id: "shared", sprite: "first" },
      { id: "unlisted", sprite: undefined },
    ]);
  });
});
