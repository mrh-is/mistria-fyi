import { beforeEach, describe, expect, it } from "vitest";

import RecipesContent from "#lib/components/recipes-content.svelte";
import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { ItemId } from "#lib/types/tracker-data.js";
import { recordValues } from "#lib/utils/record.js";

describe("<RecipesContent>", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  // Client test files share this store, so a search left open would filter their pages.

  it("drops a spoilered recipe matched by name", () => {
    const itemId = findRecipeItem(true);
    const name = getName("items", itemId, "en");
    toolbarState.setSearchQuery(name);

    const view = renderWithFeedback(RecipesContent, { locale: "en" });

    expect(view.queryByText(name)).not.toBeInTheDocument();
  });

  it("shows an unspoilered recipe matched by name", async () => {
    const itemId = findRecipeItem(false);
    const name = getName("items", itemId, "en");
    toolbarState.setSearchQuery(name);

    const view = renderWithFeedback(RecipesContent, { locale: "en" });

    await expect(view.findByText(name)).resolves.toBeInTheDocument();
  });
});

const findRecipeItem = (spoilered: boolean): ItemId => {
  const itemId = recordValues(trackerData.almanac)
    .flatMap(({ items }) => items.map(({ itemIds }) => itemIds[0]))
    .find((id) => {
      const recipeId = trackerData.items[id].sources.find(
        (source) => source.type === "recipe",
      )?.recipeId;
      return (
        recipeId !== undefined &&
        isConditionVisible(trackerData.recipes[recipeId].visibility, userState.progressionState) !==
          spoilered
      );
    });
  if (itemId === undefined) {
    throw new Error(`Expected a ${spoilered ? "spoilered" : "visible"} recipe`);
  }
  return itemId;
};
