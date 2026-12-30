import { describe, expect, it } from "vitest";

import type { Source } from "#lib/types/acquisition.js";
import type { RecipeId } from "#lib/types/tracker-data.js";

import { evaluateExpressions } from "../parse/evaluate.js";
import { parseFiddle } from "../parse/parse-fiddle.js";
import { requireGameAssetsDir } from "../test-helpers.js";
import { assignRecipeStations, requireCraftingMenus } from "./recipe-menus.js";
import { extractRecipes } from "./recipes.js";

const isLetterTriggeredSource = (source: Source) =>
  source.type === "donate_item" || source.type === "reach_day" || source.type === "ship_item";
const loadRecipeFiddle = () => {
  const { data: fiddle } = parseFiddle(requireGameAssetsDir());
  requireCraftingMenus(fiddle);
  evaluateExpressions(fiddle);
  return fiddle;
};

describe("extractRecipes — real assets", () => {
  it("assigns every extracted recipe to exactly one station", () => {
    const fiddle = loadRecipeFiddle();

    const { recipeMemberItems } = extractRecipes(fiddle, undefined);
    const stations = assignRecipeStations(fiddle, recipeMemberItems);

    expect(stations.size).toBe(recipeMemberItems.size);
    expect({
      basicWoodChest: stations.get("basic_wood_chest" as RecipeId),
      blackberryJam: stations.get("blackberry_jam" as RecipeId),
      copperArmor: stations.get("copper_armor" as RecipeId),
      essenceStoneGiant: stations.get("essence_stone_giant" as RecipeId),
      flour: stations.get("flour" as RecipeId),
      swordDragonForged: stations.get("sword_dragon_forged" as RecipeId),
    }).toStrictEqual({
      basicWoodChest: "woodcrafting",
      blackberryJam: "kitchen",
      copperArmor: "blacksmithing",
      essenceStoneGiant: "stone_refinery",
      flour: "mill",
      swordDragonForged: "dragon_forge",
    });
  });

  it("extracts over 100 recipes, including cat & dog treats", () => {
    const { data: fiddle } = parseFiddle(requireGameAssetsDir());
    requireCraftingMenus(fiddle);
    evaluateExpressions(fiddle);

    const { recipes } = extractRecipes(fiddle, undefined);

    const totalRecipes = Object.keys(recipes).length;

    expect(totalRecipes).toBeGreaterThan(100);
    expect(recipes).toHaveProperty("cat_treat");
    expect(recipes).toHaveProperty("dog_treat");
  });

  it("includes default, quest, letter, & store sources", () => {
    const { recipes } = extractRecipes(loadRecipeFiddle(), undefined);
    const withDefault = Object.values(recipes).filter((recipe) =>
      recipe.sources.some((source) => source.type === "default"),
    ).length;

    expect(withDefault).toBeGreaterThan(50);

    const withQuest = Object.values(recipes).filter((recipe) =>
      recipe.sources.some((source) => source.type === "quest"),
    ).length;

    expect(withQuest).toBeGreaterThan(10);

    const withLetterTrigger = Object.values(recipes).filter((recipe) =>
      recipe.sources.some(isLetterTriggeredSource),
    ).length;

    expect(withLetterTrigger).toBeGreaterThan(10);

    const withStore = Object.values(recipes).filter((recipe) =>
      recipe.sources.some((source) => source.type === "store"),
    ).length;

    expect(withStore).toBeGreaterThan(10);
  });

  it("maps every member item to a recipe & records nonempty name sources", () => {
    const { recipeIdByItemId, recipeNameSources, recipes } = extractRecipes(
      loadRecipeFiddle(),
      undefined,
    );

    for (const [, recipeId] of recipeIdByItemId) {
      expect(recipes[recipeId]).toBeDefined();
    }

    for (const nameSource of Object.values(recipeNameSources)) {
      expect(nameSource.englishName.length).toBeGreaterThan(0);
      expect(nameSource.itemId.length).toBeGreaterThan(0);
    }

    expect(recipeNameSources["mermaid_bed" as RecipeId]).toStrictEqual({
      englishName: "Mermaid Bed",
      itemId: "mermaid_bed_v1",
    });
  });
});
