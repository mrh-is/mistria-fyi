import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";

import { makeFiddle as makeFiddleBase } from "../test-helpers.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";
import { assignRecipeStations } from "./recipe-menus.js";
import { deriveRecipeLocaleNames } from "./recipe-names.js";
import { extractRecipes } from "./recipes.js";

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({
    chicken_statue: {},
    dungeons: {},
    festivals: {},
    fishing: {},
    items: {},
    letters: {},
    misc: {
      chicken_statue: { high_price: 100, low_price: 10 },
      wishing_well: { high_price: 500, low_price: 100 },
    },
    museum_wings: {},
    quests: {},
    requirements: {},
    stores: {},
    wishing_well: {},
    ...overrides,
  });

describe("recipes & station menus", () => {
  it("rejects recipes that match zero or multiple station menus", () => {
    const members = new Map([["widget" as RecipeId, ["widget" as ItemId]]]);
    const menu = { categories: [{ sub_categories: [{ manual_order: ["widget"] }] }] };

    expect(() => assignRecipeStations(makeFiddle(), members)).toThrow(/widget.*none/u);
    expect(() =>
      assignRecipeStations(
        makeFiddle({ ui: { crafting: { milling: menu, refining: menu } } }),
        members,
      ),
    ).toThrow(/widget.*mill, stone_refinery/u);
  });
});

/** A one-bundle set, the Void Chair, whose bundle scroll is stocked by `stores`. */
const bundleFiddle = (stores: Record<string, unknown>) =>
  makeFiddle({
    items: {
      furniture: {
        test_set: {
          default: {},
          void_bundle_scroll: { name: "Void Bundle Scroll", set_unlock: "void_set_tag" },
          void_chair: {
            name: "Void Chair",
            recipe: [{ count: 1, item: "void_essence" }],
            tags: ["void_set_tag"],
          },
        },
      },
    },
    stores,
  });

describe("extractRecipes: recipe identity", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tracks menu recipes and keeps every output of a listed recipe identity", () => {
    const millFeed = { manual_order: [] as string[], tags: ["milled_animal_feed"] };
    const fiddle = makeFiddle({
      items: {
        other: {
          materials: {
            chair_blue: { name: "Chair", recipe: [], recipe_key: "chair" },
            chair_red: { name: "Chair", recipe: [], recipe_key: "chair" },
            drink: { kitchen_tier_requirement: 2, name: "Drink", recipe: [] },
            food: { name: "Food", recipe: [], stars: 2 },
            oil: { name: "Oil", recipe: [], recipe_is_default: true },
            snack: { name: "Snack", recipe: [], tags: ["milling"] },
            treat: { name: "Treat", recipe: [], tags: ["milled_animal_feed"] },
          },
        },
      },
      ui: {
        crafting: {
          cooking: { categories: [] },
          milling: {
            categories: [{ sub_categories: [millFeed] }],
          },
          woodcrafting: {
            categories: [{ sub_categories: [{ manual_order: ["chair_red"] }] }],
          },
        },
      },
    });

    const { recipeIdByItemId, recipes } = extractRecipes(fiddle);

    expect(Object.keys(recipes).toSorted()).toStrictEqual(["chair", "drink", "food", "treat"]);
    expect(recipeIdByItemId.get("chair_blue")).toBe("chair");
    expect(recipeIdByItemId.has("oil")).toBe(false);

    millFeed.manual_order.push("oil");

    expect(extractRecipes(fiddle).recipeIdByItemId.get("oil")).toBe("oil");
  });

  it.each([["blacksmithing", 3], "blacksmithing"])("rejects malformed recipe tags: %j", (tags) => {
    const fiddle = makeFiddle({
      items: { weapons: { swords: { dragon_forged_sword: { recipe: [], tags } } } },
    });

    expect(() => extractRecipes(fiddle, {})).toThrow("dragon_forged_sword.tags in items.toml");
  });

  it("groups colorway items by recipe_key into a single recipe", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            chair_blue: {
              name: "Sapling Chair",
              recipe: [{ count: 5, item: "wood" }],
              recipe_key: "sapling_chair",
            },
            chair_green: {
              name: "Sapling Chair",
              recipe: [{ count: 5, item: "wood" }],
              recipe_key: "sapling_chair",
            },
            chair_purple: {
              name: "Sapling Chair",
              recipe: [{ count: 5, item: "wood" }],
              recipe_key: "sapling_chair",
            },
            default: {},
          },
        },
      },
    });

    const { recipeIdByItemId, recipeMemberItems, recipeNameSources, recipes } = extractRecipes(
      fiddle,
      undefined,
    );
    const recipe = recipes["sapling_chair" as RecipeId];

    expect(recipe).toBeDefined();
    expect(recipeNameSources["sapling_chair" as RecipeId]).toStrictEqual({
      englishName: "Sapling Chair",
      itemId: "chair_blue",
    });
    expect(recipeMemberItems.get("sapling_chair" as RecipeId)).toStrictEqual([
      "chair_blue",
      "chair_green",
      "chair_purple",
    ]);
    expect(recipe.sources).toStrictEqual([]);
    expect(recipeIdByItemId.get("chair_blue")).toBe("sapling_chair");
  });

  it("emits default source when all members have recipe_is_default", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            basic_table: {
              name: "Basic Table",
              recipe: [{ count: 3, item: "wood" }],
              recipe_is_default: true,
              recipe_key: "basic_table",
            },
            basic_table_oak: {
              name: "Basic Table",
              recipe: [{ count: 3, item: "wood" }],
              recipe_is_default: true,
              recipe_key: "basic_table",
            },
            default: {},
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["basic_table" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ type: "default" }]);
    expect(recipe).not.toHaveProperty("defaultUnlocked");
  });
});

describe("extractRecipes: member defaults & quest rewards", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects members that disagree on recipe_is_default", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            mixed_a: {
              name: "Mixed Item",
              recipe: [{ count: 1, item: "wood" }],
              recipe_is_default: true,
              recipe_key: "mixed_group",
            },
            mixed_b: {
              name: "Mixed Item",
              recipe: [{ count: 1, item: "wood" }],
              recipe_key: "mixed_group",
            },
          },
        },
      },
    });

    expect(() => extractRecipes(fiddle)).toThrow(/mixed.*recipe_is_default/u);
  });

  it("maps quest crafting_scroll rewards to recipe sources", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            chair_green: {
              name: "Sapling Chair",
              recipe: [{ count: 5, item: "wood" }],
              recipe_key: "sapling_chair",
            },
            default: {},
          },
        },
      },
      quests: {
        stillwell_challenges: {
          green_sapling_surprise: {
            name: "Green Sapling Surprise",
            rewards: [{ renown: 100 }, { crafting_scroll: "chair_green" }],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["sapling_chair" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        questId: "green_sapling_surprise",
        questType: "mission",
        trigger: "completion",
        type: "quest",
      },
    ]);
  });

  it("maps recipe_scroll rewards for cooked dishes without recipe_key", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            vegetable_soup: {
              name: "Vegetable Soup",
              recipe: [{ count: 1, item: "potato" }],
            },
          },
        },
      },
      quests: {
        story_quests: {
          cooking_101: {
            name: "Cooking 101",
            rewards: [{ recipe_scroll: "vegetable_soup" }, { renown: 20 }],
          },
        },
      },
    });

    const { recipeNameSources, recipes } = extractRecipes(fiddle);
    const recipe = recipes["vegetable_soup" as RecipeId];

    expect(recipe).toBeDefined();
    expect(recipe.sources).toStrictEqual([
      { questId: "cooking_101", questType: "story", trigger: "completion", type: "quest" },
    ]);
    expect(recipeNameSources["vegetable_soup" as RecipeId].englishName).toBe("Vegetable Soup");
  });

  it("ignores recipe scroll rewards from quest groups outside the explicit subset", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            heart_chair: {
              name: "Heart Chair",
              recipe: [{ count: 5, item: "wood" }],
            },
          },
        },
      },
      quests: {
        heart_quests: {
          heart_chair_reward: {
            rewards: [{ crafting_scroll: "heart_chair" }],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);

    expect(recipes["heart_chair" as RecipeId].sources).toStrictEqual([]);
  });
});

describe("extractRecipes: membership & scroll validation", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("excludes items without a recipe array or recipe_key", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          crops_and_forage: {
            default: {},
            potato: { name: "Potato", tags: ["crop"] },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);

    expect(Object.keys(recipes)).toStrictEqual([]);
  });

  it("sorts recipeMemberItems alphabetically", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            aaa_first: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
              recipe_key: "widget",
            },
            default: {},
            zzz_last: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
              recipe_key: "widget",
            },
          },
        },
      },
    });

    const { recipeMemberItems } = extractRecipes(fiddle);

    expect(recipeMemberItems.get("widget" as RecipeId)).toStrictEqual(["aaa_first", "zzz_last"]);
  });

  it("rejects unresolved scroll targets", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: {
          some_quest: {
            name: "Some Quest",
            rewards: [{ recipe_scroll: "unknown_dish" }],
          },
        },
      },
    });

    expect(() => extractRecipes(fiddle)).toThrow(/unknown_dish.*no matching item/u);
  });

  it.each([
    { kind: "unparseable-reached-date", requirements: { reached_date: "unparseable" } },
    { kind: "letter-without-trigger", requirements: {} },
  ])("rejects invalid recipe letter triggers ($kind)", ({ kind, requirements }) => {
    const fiddle = makeFiddle({
      items: {
        food: { dishes: { soup: { name: "Soup", recipe: [{ count: 1, item: "turnip" }] } } },
      },
      letters: { bad_letter: { items: [{ recipe_scroll: "soup" }], requirements } },
    });

    expect(() => extractRecipes(fiddle)).toThrow(kind);
  });

  it("rejects an item ID that collides with a different recipe group", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          craftables: {
            first: { name: "First", recipe: [], recipe_key: "second" },
            third: { name: "Third", recipe: [], recipe_key: "first" },
          },
        },
      },
    });

    expect(() => extractRecipes(fiddle)).toThrow(/recipe-id-collision/u);
  });
});

describe("extractRecipes: letters, stores, & museum rewards", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps letter recipe_scroll with shipped_item requirement", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            tomato_soup: {
              name: "Tomato Soup",
              recipe: [{ count: 2, item: "tomato" }],
            },
          },
        },
      },
      letters: {
        tomato_letter: {
          items: [{ recipe_scroll: "tomato_soup" }],
          requirements: { shipped_item: "tomato" },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["tomato_soup" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ triggerItemId: "tomato", type: "ship_item" }]);
  });

  it("maps store recipe_scroll via categories[] to store source", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            fancy_lamp: {
              name: "Fancy Lamp",
              recipe: [{ count: 2, item: "glass" }],
            },
          },
        },
      },
      stores: {
        furniture_store: {
          categories: [{ constant_stock: [{ recipe_scroll: "fancy_lamp" }] }],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["fancy_lamp" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ storeId: "furniture_store", type: "store" }]);
  });

  it("maps store include_recipe=true to store source", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            bookshelf: {
              name: "Bookshelf",
              recipe: [{ count: 10, item: "wood" }],
            },
            default: {},
          },
        },
      },
      stores: {
        general_store: {
          categories: [{ constant_stock: [{ include_recipe: true, item: "bookshelf" }] }],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["bookshelf" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ storeId: "general_store", type: "store" }]);
  });

  it("maps store seasonal stock scrolls via categories[]", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            summer_chair: {
              name: "Summer Chair",
              recipe: [{ count: 3, item: "wood" }],
            },
          },
        },
      },
      stores: {
        seasonal_store: {
          categories: [{ seasonal: { summer: [{ crafting_scroll: "summer_chair" }] } }],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["summer_chair" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { seasons: ["summer"], type: "season" },
        storeId: "seasonal_store",
        type: "store",
      },
    ]);
  });
});

describe("extractRecipes: museum & chicken statue rewards", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps museum wing crafting_scroll to museum_donation source", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            fossil_table: {
              name: "Fossil Table",
              recipe: [{ count: 5, item: "stone" }],
            },
          },
        },
      },
      museum_wings: {
        archaeology: {
          rewards: [{ entries: [{ crafting_scroll: "fossil_table" }] }],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["fossil_table" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { setCount: 1, type: "museum_donation", wingId: "archaeology" },
    ]);
  });

  it("maps chicken statue recipe_scroll to chicken_statue source", () => {
    const fiddle = makeFiddle({
      chicken_statue: {
        common: {
          small_roll: [{ recipe_scroll: "egg_dish" }],
        },
      },
      items: {
        other: {
          cooked_dishes: {
            default: {},
            egg_dish: {
              name: "Egg Dish",
              recipe: [{ count: 1, item: "egg" }],
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["egg_dish" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ cost: 10, type: "chicken_statue" }]);
  });

  it("rejects non-numeric chicken statue prices", () => {
    const fiddle = makeFiddle({
      chicken_statue: {
        common: {
          small_roll: [{ recipe_scroll: "egg_dish" }],
        },
      },
      items: {
        other: {
          cooked_dishes: {
            default: {},
            egg_dish: {
              name: "Egg Dish",
              recipe: [{ count: 1, item: "egg" }],
            },
          },
        },
      },
      misc: {
        chicken_statue: { high_price: 100, low_price: "10" },
        wishing_well: { high_price: 500, low_price: 100 },
      },
    });

    expect(() => extractRecipes(fiddle)).toThrow(
      'Invalid or missing numeric value "misc.chicken_statue.low_price"',
    );
  });
});

describe("extractRecipes: fishing chests & wishing wells", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps fishing chest entries with kind=recipe to treasure_chest source", () => {
    const fiddle = makeFiddle({
      fishing: {
        chest_tables: {
          bronze: {
            items: [{ kind: "recipe", value: "fish_stew" }],
          },
        },
      },
      items: {
        other: {
          cooked_dishes: {
            default: {},
            fish_stew: {
              name: "Fish Stew",
              recipe: [{ count: 1, item: "fish" }],
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["fish_stew" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ tier: "bronze", type: "treasure_chest" }]);
  });

  it("maps wishing well recipe_scroll to wishing_well source", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            wish_cake: {
              name: "Wish Cake",
              recipe: [{ count: 1, item: "flour" }],
            },
          },
        },
      },
      wishing_well: {
        common: {
          large_roll: [{ recipe_scroll: "wish_cake" }],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["wish_cake" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ cost: 500, type: "wishing_well" }]);
  });

  it("rejects missing wishing well prices", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            wish_cake: {
              name: "Wish Cake",
              recipe: [{ count: 1, item: "flour" }],
            },
          },
        },
      },
      misc: {
        chicken_statue: { high_price: 100, low_price: 10 },
        wishing_well: { low_price: 100 },
      },
      wishing_well: {
        common: {
          large_roll: [{ recipe_scroll: "wish_cake" }],
        },
      },
    });

    expect(() => extractRecipes(fiddle)).toThrow(
      'Invalid or missing numeric value "misc.wishing_well.high_price"',
    );
  });
});

describe("extractRecipes: festival & Mines sources", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps festival recipe_scroll via stocks[storeId] to festival source", () => {
    const fiddle = makeFiddle({
      festivals: {
        harvest: {
          stocks: {
            nora_souvenir_stall: [{ recipe_scroll: "festival_treat", tier_required: 2 }],
          },
        },
      },
      items: {
        other: {
          cooked_dishes: {
            default: {},
            festival_treat: {
              name: "Festival Treat",
              recipe: [{ count: 1, item: "sugar" }],
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["festival_treat" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { seasons: ["fall"], type: "season" },
        festivalId: "harvest",
        storeId: "nora_souvenir_stall",
        type: "festival",
      },
    ]);
  });

  it("ignores dungeon_delicacies items (gives dishes, not recipes)", () => {
    const fiddle = makeFiddle({
      dungeons: {
        dungeons: {
          biomes: [
            {
              dungeon_delicacies: ["cave_stew"],
              furniture: [],
              taste_maker: [],
            },
          ],
        },
      },
      items: {
        other: {
          cooked_dishes: {
            cave_stew: {
              name: "Cave Stew",
              recipe: [{ count: 2, item: "mushroom" }],
            },
            default: {},
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["cave_stew" as RecipeId];

    expect(recipe.sources).toStrictEqual([]);
  });

  it("maps taste_maker items to mines_chest source", () => {
    const fiddle = makeFiddle({
      dungeons: {
        dungeons: {
          biomes: [
            {
              dungeon_delicacies: [],
              furniture: [],
              taste_maker: ["spicy_soup"],
            },
          ],
        },
      },
      items: {
        other: {
          cooked_dishes: {
            default: {},
            spicy_soup: {
              name: "Spicy Soup",
              recipe: [{ count: 1, item: "pepper" }],
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["spicy_soup" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { biomeId: "biome_1", perkId: "taste_maker", type: "mines_chest" },
    ]);
  });

  it("maps biome furniture items to mines_dig_site source", () => {
    const fiddle = makeFiddle({
      dungeons: {
        dungeons: {
          biomes: [
            {
              dungeon_delicacies: [],
              furniture: ["cave_shelf"],
              taste_maker: [],
            },
          ],
        },
      },
      items: {
        furniture: {
          cave_set: {
            cave_shelf: {
              name: "Cave Shelf",
              recipe: [{ count: 5, item: "stone" }],
            },
            default: {},
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["cave_shelf" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { biomeId: "biome_1", perkId: "natural_beauty", type: "mines_dig_site" },
    ]);
  });
});

describe("extractRecipes: default markers & store availability", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs diagnostic for items with recipe_is_default but no recipe array or recipe_key", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          materials: {
            default: {},
            ore_gold: {
              name: "Gold Ore",
              recipe_is_default: true,
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);

    expect(recipes["ore_gold" as RecipeId]).toBeUndefined();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("ore_gold"));
  });

  it("rejects a malformed recipe_is_default on an item without a recipe", () => {
    const fiddle = makeFiddle({
      items: { other: { materials: { ore_gold: { name: "Gold Ore", recipe_is_default: 1 } } } },
    });

    expect(() => extractRecipes(fiddle)).toThrow("Expected boolean for recipe_is_default");
  });

  it("retains repaired-store availability on recipe stock", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            inn_special: {
              name: "Inn Special",
              recipe: [{ count: 1, item: "flour" }],
            },
          },
        },
      },
      stores: {
        sleeping_dragon_inn: {
          categories: [
            {
              constant_stock: [
                {
                  recipe_scroll: "inn_special",
                  requirements: { repaired_inn: true },
                },
              ],
            },
          ],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["inn_special" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { predicate: "repaired_inn", type: "gamePredicate", value: true },
        storeId: "sleeping_dragon_inn",
        type: "store",
      },
    ]);
  });

  it("retains perk availability on recipe stock", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            espresso: {
              name: "Espresso",
              recipe: [{ count: 1, item: "coffee_beans" }],
            },
          },
        },
      },
      stores: {
        darcy_stall: {
          categories: [
            {
              constant_stock: [
                {
                  include_recipe: true,
                  item: "espresso",
                  requirements: { has_perk: "espresso_yourself" },
                },
              ],
            },
          ],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["espresso" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { perkId: "espresso_yourself", type: "perkUnlocked" },
        storeId: "darcy_stall",
        type: "store",
      },
    ]);
  });
});

describe("extractRecipes: dated & spouse letters", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shares spouse and explicit year-one letter semantics with items", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          dishes: {
            first_year_soup: { name: "First Year Soup", recipe: [] },
            spouse_soup: { name: "Spouse Soup", recipe: [] },
          },
        },
      },
      letters: {
        spouse_recipe: {
          items: [{ recipe_scroll: "spouse_soup" }],
          requirements: { is_spouse: "juniper" },
        },
        year_recipe: {
          items: [{ recipe_scroll: "first_year_soup" }],
          requirements: { reached_date: { day: 5, season: "summer", year: 1 } },
        },
      },
    });
    const { recipes } = extractRecipes(fiddle);

    expect(recipes["spouse_soup" as RecipeId].sources).toStrictEqual([
      { type: "spouseGift", villagerId: "juniper" },
    ]);
    expect(recipes["first_year_soup" as RecipeId].sources).toStrictEqual([
      { triggerDate: { day: 5, season: "summer", year: 1 }, type: "reach_day" },
    ]);
  });

  it("maps letter recipe_scroll with reached_date requirement to letter source with triggerDate", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            seasonal_dish: {
              name: "Seasonal Dish",
              recipe: [{ count: 1, item: "pumpkin" }],
            },
          },
        },
      },
      letters: {
        fall_letter: {
          items: [{ recipe_scroll: "seasonal_dish" }],
          requirements: { reached_date: { day: 15, season: "fall" } },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["seasonal_dish" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { triggerDate: { day: 15, season: "fall" }, type: "reach_day" },
    ]);
  });

  it("preserves distinct reached_date letter sources for the same recipe", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            seasonal_dish: {
              name: "Seasonal Dish",
              recipe: [{ count: 1, item: "pumpkin" }],
            },
          },
        },
      },
      letters: {
        first_letter: {
          items: [{ recipe_scroll: "seasonal_dish" }],
          requirements: { reached_date: { day: 15, season: "fall" } },
        },
        second_letter: {
          items: [{ recipe_scroll: "seasonal_dish" }],
          requirements: { reached_date: { day: 16, season: "fall" } },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["seasonal_dish" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { triggerDate: { day: 15, season: "fall" }, type: "reach_day" },
      { triggerDate: { day: 16, season: "fall" }, type: "reach_day" },
    ]);
  });
});

describe("extractRecipes: source deduplication & ordering", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deduplicates identical sources from different chest tiers", () => {
    const fiddle = makeFiddle({
      fishing: {
        chest_tables: {
          bronze: { items: [{ kind: "recipe", value: "rare_fish" }] },
          gold: { items: [{ kind: "recipe", value: "rare_fish" }] },
          silver: { items: [{ kind: "recipe", value: "rare_fish" }] },
        },
      },
      items: {
        other: {
          cooked_dishes: {
            default: {},
            rare_fish: {
              name: "Rare Fish Dish",
              recipe: [{ count: 3, item: "fish" }],
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["rare_fish" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { tier: "bronze", type: "treasure_chest" },
      { tier: "gold", type: "treasure_chest" },
      { tier: "silver", type: "treasure_chest" },
    ]);
  });

  it("sorts sources by type then by detail fields", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            multi_source_item: {
              name: "Multi Source",
              recipe: [{ count: 1, item: "wood" }],
            },
          },
        },
      },
      quests: {
        fetch_quests: {
          get_multi: {
            name: "Get Multi",
            rewards: [{ recipe_scroll: "multi_source_item" }],
          },
        },
      },
      stores: {
        aaa_store: {
          categories: [{ constant_stock: [{ recipe_scroll: "multi_source_item" }] }],
        },
        zzz_store: {
          categories: [{ constant_stock: [{ recipe_scroll: "multi_source_item" }] }],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["multi_source_item" as RecipeId];

    expect(recipe.sources[0].type).toBe("quest");
    expect(recipe.sources[1]).toStrictEqual({ storeId: "aaa_store", type: "store" });
    expect(recipe.sources[2]).toStrictEqual({ storeId: "zzz_store", type: "store" });
  });
});

const mermaidBedName = (locale: string) => [
  locale,
  {
    mermaid_bed_single_blue: locale === "ja" ? "マーメイドシングルベッド" : "Mermaid Single Bed",
  },
];

describe("extractRecipes: display names & scroll keys", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("collapses single/double bed names into a unified bed name", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          beds: {
            default: {},
            mermaid_bed_double_blue: {
              name: "Mermaid Double Bed",
              recipe: [{ count: 8, item: "wood" }],
              recipe_key: "mermaid_bed",
            },
            mermaid_bed_single_blue: {
              name: "Mermaid Single Bed",
              recipe: [{ count: 5, item: "wood" }],
              recipe_key: "mermaid_bed",
            },
            mermaid_bed_single_green: {
              name: "Mermaid Single Bed",
              recipe: [{ count: 5, item: "wood" }],
              recipe_key: "mermaid_bed",
            },
          },
        },
      },
    });

    const { recipeNameSources } = extractRecipes(fiddle);

    expect(recipeNameSources["mermaid_bed" as RecipeId]).toStrictEqual({
      englishName: "Mermaid Bed",
      itemId: "mermaid_bed_single_blue",
    });

    const itemLocaleNames = Object.fromEntries(
      ["en", "es", "fr", "ja", "ko", "ru", "zh-Hans", "zh-Hant"].map((entry) =>
        mermaidBedName(entry),
      ),
    ) as never;
    const localeNames = deriveRecipeLocaleNames(recipeNameSources, itemLocaleNames);

    expect(localeNames.en["mermaid_bed" as RecipeId]).toBe("Mermaid Bed");
    expect(localeNames.ja["mermaid_bed" as RecipeId]).toBe("マーメイドシングルベッド");
  });

  it("produces empty results for empty data", () => {
    const fiddle = makeFiddle();

    const { recipeIdByItemId, recipes } = extractRecipes(fiddle);

    expect(Object.keys(recipes)).toStrictEqual([]);
    expect(recipeIdByItemId.size).toBe(0);
  });

  it("resolves scroll targets that are recipe keys directly", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            widget_blue: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
              recipe_key: "widget",
            },
          },
        },
      },
      quests: {
        fetch_quests: {
          widget_quest: {
            name: "Widget Quest",
            rewards: [{ crafting_scroll: "widget" }],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["widget" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { questId: "widget_quest", questType: "fetch", trigger: "completion", type: "quest" },
    ]);
  });
});

describe("extractRecipes: donations & engagement", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps letter recipe_scroll with donated_item requirement", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            rare_stew: {
              name: "Rare Stew",
              recipe: [{ count: 1, item: "rare_mushroom" }],
            },
          },
        },
      },
      letters: {
        museum_reward_letter: {
          items: [{ recipe_scroll: "rare_stew" }],
          requirements: { donated_item: "ancient_fossil" },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["rare_stew" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      { triggerItemId: "ancient_fossil", type: "donate_item" },
    ]);
  });

  it("emits an engagement source for the engagement ring", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          rings: {
            default: {},
            engagement_ring: {
              name: "Engagement Ring",
              recipe: [{ count: 1, item: "gold_bar" }],
            },
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["engagement_ring" as RecipeId];

    expect(recipe.sources).toStrictEqual([{ type: "engagement" }]);
  });
});

describe("extractRecipes: fetch quest requirements", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves a scalar has_item fetch quest requirement to requestedItemId", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            widget: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
            },
          },
        },
      },
      quests: {
        fetch_quests: {
          get_widget: {
            name: "Get Widget",
            rewards: [{ recipe_scroll: "widget" }],
            stages: [{ requirements: { has_item: "wild_berries" } }],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["widget" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        questId: "get_widget",
        questType: "fetch",
        requestedItemId: "wild_berries",
        trigger: "completion",
        type: "quest",
      },
    ]);
  });

  it("resolves a quantity-object has_item fetch quest requirement to requestedItemId", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            widget: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
            },
          },
        },
      },
      quests: {
        fetch_quests: {
          get_widget: {
            name: "Get Widget",
            rewards: [{ recipe_scroll: "widget" }],
            stages: [{ requirements: { has_item: { wild_berries: 5 } } }],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["widget" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        questId: "get_widget",
        questType: "fetch",
        requestedItemId: "wild_berries",
        trigger: "completion",
        type: "quest",
      },
    ]);
  });

  it("resolves an array-of-objects has_item fetch quest requirement to requestedItemId", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            widget: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
            },
          },
        },
      },
      quests: {
        fetch_quests: {
          get_widget: {
            name: "Get Widget",
            rewards: [{ recipe_scroll: "widget" }],
            stages: [
              {
                requirements: {
                  has_item: [{ wild_berries: 5 }, { truffle: 1 }],
                },
              },
            ],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["widget" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        questId: "get_widget",
        questType: "fetch",
        requestedItemId: "wild_berries",
        trigger: "completion",
        type: "quest",
      },
    ]);
  });
});

describe("extractRecipes: cooking challenge recipes", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves Tali challenge item IDs through itemIdToRecipeId to challengeRecipeId", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            challenge_dish: {
              name: "Challenge Dish",
              recipe: [{ count: 1, item: "fish" }],
            },
            default: {},
            widget: {
              name: "Widget",
              recipe: [{ count: 1, item: "wood" }],
            },
          },
        },
      },
      quests: {
        tali_challenges: {
          challenge_one: {
            name: "Challenge One",
            rewards: [{ recipe_scroll: "widget" }],
            stages: [{ requirements: { has_item: "challenge_dish" } }],
          },
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["widget" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        challengeRecipeId: "challenge_dish",
        questId: "challenge_one",
        questType: "cooking",
        trigger: "completion",
        type: "quest",
      },
    ]);
  });
});

describe("extractRecipes: stock requirement metadata: named requirements", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves a repaired_general_store named requirement to questCompleted stockGate", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            general_dish: {
              name: "General Dish",
              recipe: [{ count: 1, item: "flour" }],
            },
          },
        },
      },
      requirements: {
        repaired_general_store: { seen_cutscene: "repair_the_general_store_pt_2" },
      },
      stores: {
        general: {
          categories: [
            {
              constant_stock: [
                {
                  recipe_scroll: "general_dish",
                  requirements: { repaired_general_store: true },
                },
              ],
            },
          ],
        },
      },
    });
    const cutsceneMap: CutsceneQuestMap = {
      repair_the_general_store_pt_2: {
        phase: "completed",
        questId: "repair_the_general_store" as never,
      },
    };

    const { recipes } = extractRecipes(fiddle, cutsceneMap);
    const recipe = recipes["general_dish" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { questId: "repair_the_general_store", state: "completed", type: "quest" },
        stockGate: { questId: "repair_the_general_store", type: "questCompleted" },
        storeId: "general",
        type: "store",
      },
    ]);
  });

  it("resolves unlocked_deep_woods through the supplied cutscene map instead of collapsing to always", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            deep_woods_dish: {
              name: "Deep Woods Dish",
              recipe: [{ count: 1, item: "mushroom" }],
            },
            default: {},
          },
        },
      },
      requirements: {
        unlocked_deep_woods: { seen_cutscene: "destroy_vines_eastern_road" },
      },
      stores: {
        general: {
          categories: [
            {
              constant_stock: [
                {
                  recipe_scroll: "deep_woods_dish",
                  requirements: { unlocked_deep_woods: true },
                },
              ],
            },
          ],
        },
      },
    });
    const cutsceneMap: CutsceneQuestMap = {
      destroy_vines_eastern_road: {
        phase: "available",
        questId: "destroy_the_vines" as never,
      },
    };

    const { recipes } = extractRecipes(fiddle, cutsceneMap);
    const recipe = recipes["deep_woods_dish" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { questId: "destroy_the_vines", state: "available", type: "quest" },
        stockGate: { questId: "destroy_the_vines", type: "questAvailable" },
        storeId: "general",
        type: "store",
      },
    ]);
  });
});

describe("extractRecipes: stock requirement metadata: exact dates & upgrades", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("preserves day-level reached_date as an unknown availability gate", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            dated_dish: {
              name: "Dated Dish",
              recipe: [{ count: 1, item: "flour" }],
            },
            default: {},
          },
        },
      },
      stores: {
        general: {
          categories: [
            {
              constant_stock: [
                {
                  recipe_scroll: "dated_dish",
                  requirements: { reached_date: { day: 1, season: "spring" } },
                },
              ],
            },
          ],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["dated_dish" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: {
          predicate: "reached_date",
          type: "gamePredicate",
          value: { day: 1, season: "spring" },
        },
        storeId: "general",
        type: "store",
      },
    ]);
  });

  it("carries the resolved completion condition on an upgrade-gated scroll bundle", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          test_set: {
            default: {},
            void_bundle_scroll: {
              name: "Void Bundle Scroll",
              set_unlock: "void_set_tag",
            },
            void_chair: {
              name: "Void Chair",
              recipe: [{ count: 1, item: "void_essence" }],
              tags: ["void_set_tag"],
            },
          },
        },
      },
      requirements: {
        repaired_general_store: { seen_cutscene: "repair_the_general_store_pt_2" },
      },
      stores: {
        general: {
          categories: [
            {
              constant_stock: [
                {
                  item: "void_bundle_scroll",
                  requirements: { repaired_general_store: true },
                },
              ],
            },
          ],
        },
      },
    });
    const cutsceneMap: CutsceneQuestMap = {
      repair_the_general_store_pt_2: {
        phase: "completed",
        questId: "repair_the_general_store" as never,
      },
    };

    const { recipes } = extractRecipes(fiddle, cutsceneMap);
    const recipe = recipes["void_chair" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { questId: "repair_the_general_store", state: "completed", type: "quest" },
        bundleItemId: "void_bundle_scroll",
        stockGate: { questId: "repair_the_general_store", type: "questCompleted" },
        storeId: "general",
        type: "scroll_bundle",
      },
    ]);
  });
});

describe("extractRecipes: stock requirement metadata: multiple bundles & perk gates", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("a scroll bundle stocked more than once", () => {
    it("accepts identical listings", () => {
      const fiddle = bundleFiddle({
        general: {
          categories: [
            { constant_stock: ["void_bundle_scroll"], random_stock: ["void_bundle_scroll"] },
          ],
        },
      });

      expect(extractRecipes(fiddle).recipes["void_chair" as RecipeId].sources).toStrictEqual([
        { bundleItemId: "void_bundle_scroll", storeId: "general", type: "scroll_bundle" },
      ]);
    });

    it("throws when the listings name different stores instead of letting stock order decide", () => {
      const fiddle = bundleFiddle({
        carpenter: { categories: [{ random_stock: ["void_bundle_scroll"] }] },
        general: { categories: [{ seasonal: { spring: ["void_bundle_scroll"] } }] },
      });

      expect(() => extractRecipes(fiddle)).toThrow(
        /Scroll bundle set "void_set_tag" has conflicting store listings/u,
      );
    });
  });

  it("retains the Espresso Machine perk gate", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          cooked_dishes: {
            default: {},
            espresso: {
              name: "Espresso",
              recipe: [{ count: 1, item: "coffee_beans" }],
            },
          },
        },
      },
      stores: {
        darcy_stall: {
          categories: [
            {
              constant_stock: [
                {
                  include_recipe: true,
                  item: "espresso",
                  requirements: { has_perk: "espresso_yourself" },
                },
              ],
            },
          ],
        },
      },
    });

    const { recipes } = extractRecipes(fiddle);
    const recipe = recipes["espresso" as RecipeId];

    expect(recipe.sources).toStrictEqual([
      {
        availability: { perkId: "espresso_yourself", type: "perkUnlocked" },
        storeId: "darcy_stall",
        type: "store",
      },
    ]);
  });
});
