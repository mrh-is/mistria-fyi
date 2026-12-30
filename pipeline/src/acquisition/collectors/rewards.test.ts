import { describe, expect, it } from "vitest";

import type { CosmeticId, ItemId, RecipeId } from "#lib/types/tracker-data.js";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { createRequirementContext } from "../../parse/requirements.js";
import { makeFiddle as makeFiddleBase } from "../../test-helpers.js";
import { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { collectRewardSources as collectRewardSourcesImpl } from "./rewards.js";

const collectRewardSources = (
  fiddle: Parameters<typeof collectRewardSourcesImpl>[0],
  items: SourceAccumulator<"items">,
  cosmetics = new SourceAccumulator("cosmetics"),
): void => {
  collectRewardSourcesImpl(
    fiddle,
    {
      accumulator: items,
      animalCosmeticAccumulator: new AnimalCosmeticSourceAccumulator(),
      cosmeticAccumulator: cosmetics,
      petCosmeticAccumulator: new SourceAccumulator("petCosmetics"),
      recipes: {
        diagnostics: new PipelineDiagnostics(),
        knownRecipeIds: new Set(),
        recipeIdByItemId: new Map(),
        sources: new SourceAccumulator("recipes"),
      },
    },
    createRequirementContext(fiddle.requirements as Record<string, unknown> | undefined),
  );
};

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({
    cutscenes: {},
    dates: {},
    festivals: {},
    letters: {},
    museum_wings: {},
    quests: {},
    renown: {},
    ...overrides,
  });

describe("collectRewardSources", () => {
  it.each([{ day: "2" }, { year: "1" }, { season: "monsoon" }, []])(
    "rejects malformed letter dates: %j",
    (reachedDate) => {
      const fiddle = makeFiddle({
        letters: {
          spring_gift: { items: [{ item: "axe" }], requirements: { reached_date: reachedDate } },
        },
      });

      expect(() => {
        collectRewardSources(fiddle, new SourceAccumulator("items"));
      }).toThrow("spring_gift.requirements.reached_date");
    },
  );
});

describe("collectRewardSources: quest rewards", () => {
  it("adds a quest source for item rewards", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: {
          gather_wood: {
            rewards: [{ item: "axe" }],
          },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("axe" as ItemId)).toStrictEqual([
      { questId: "gather_wood", trigger: "completion", type: "quest" },
    ]);
  });

  it("adds a quest source for player_cosmetic rewards", () => {
    const fiddle = makeFiddle({
      quests: {
        story_quests: {
          the_spring_festival: {
            rewards: [{ player_cosmetic: "head_special_flower_crown" }],
          },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    const cosmeticAcc = new SourceAccumulator("cosmetics");
    collectRewardSources(fiddle, acc, cosmeticAcc);

    expect(cosmeticAcc.get("head_special_flower_crown" as CosmeticId)).toStrictEqual([
      { questId: "the_spring_festival", trigger: "completion", type: "quest" },
    ]);
  });

  it("handles tiered quest rewards", () => {
    const fiddle = makeFiddle({
      quests: {
        story_quests: {
          the_spring_festival: {
            rewards: [
              {
                tiers: [
                  { required_score: 10, rewards: [{ item: "spring_planter" }] },
                  { required_score: 50, rewards: [{ player_cosmetic: "flower_crown" }] },
                ],
              },
            ],
          },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    const cosmeticAcc = new SourceAccumulator("cosmetics");
    collectRewardSources(fiddle, acc, cosmeticAcc);

    expect(acc.get("spring_planter" as ItemId)).toStrictEqual([
      { questId: "the_spring_festival", trigger: "completion", type: "quest" },
    ]);
    expect(cosmeticAcc.get("flower_crown" as CosmeticId)).toStrictEqual([
      { questId: "the_spring_festival", trigger: "completion", type: "quest" },
    ]);
  });

  it.each([
    { tiers: {} },
    { tiers: ["planter"] },
    { tiers: [{ rewards: "planter" }] },
    { tiers: [{ rewards: ["planter"] }] },
  ])("rejects malformed reward tiers: %j", (reward) => {
    const fiddle = makeFiddle({
      quests: { story_quests: { the_spring_festival: { rewards: [reward] } } },
    });

    expect(() => {
      collectRewardSources(fiddle, new SourceAccumulator("items"));
    }).toThrow(/Expected (?:array|record) for/u);
  });

  it("handles staged quest rewards", () => {
    const fiddle = makeFiddle({
      quests: {
        story_quests: {
          multi_stage: {
            rewards: [],
            stages: [
              { rewards: [{ item: "stage_1_reward" }] },
              { rewards: [{ item: "stage_2_reward" }] },
            ],
          },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("stage_1_reward" as ItemId)).toStrictEqual([
      { questId: "multi_stage", trigger: "completion", type: "quest" },
    ]);
    expect(acc.get("stage_2_reward" as ItemId)).toStrictEqual([
      { questId: "multi_stage", trigger: "completion", type: "quest" },
    ]);
  });

  it("skips default and non-object quests", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: {
          default: { rewards: [{ item: "skip_this" }] },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("skip_this" as ItemId)).toStrictEqual([]);
  });
});

describe("collectRewardSources: festival stock", () => {
  it("adds a festival source with festival and store IDs", () => {
    const fiddle = makeFiddle({
      festivals: {
        spring: {
          stocks: {
            vendor_a: [{ item: "flower_crown" }],
          },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("flower_crown" as ItemId)).toStrictEqual([
      {
        availability: { seasons: ["spring"], type: "season" },
        festivalId: "spring",
        storeId: "vendor_a",
        type: "festival",
      },
    ]);
  });

  it("includes cosmetic targets", () => {
    const fiddle = makeFiddle({
      festivals: {
        summer: {
          stocks: {
            vendor: [{ cosmetic: "sun_hat" }],
          },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    const cosmetics = new SourceAccumulator("cosmetics");
    collectRewardSources(fiddle, acc, cosmetics);

    expect(cosmetics.get("sun_hat" as CosmeticId)).toStrictEqual([
      {
        availability: { seasons: ["summer"], type: "season" },
        festivalId: "summer",
        storeId: "vendor",
        type: "festival",
      },
    ]);
  });
});

describe("collectRewardSources: renown rewards", () => {
  it("adds a renown source with the correct level", () => {
    const fiddle = makeFiddle({
      renown: {
        rewards: [{ item: "bronze_medal" }, { cosmetic: "silver_hat" }, { item: "gold_trophy" }],
      },
    });

    const acc = new SourceAccumulator("items");
    const cosmetics = new SourceAccumulator("cosmetics");
    collectRewardSources(fiddle, acc, cosmetics);

    expect(acc.get("bronze_medal" as ItemId)).toStrictEqual([{ level: 1, type: "renown" }]);
    expect(cosmetics.get("silver_hat" as CosmeticId)).toStrictEqual([{ level: 2, type: "renown" }]);
    expect(acc.get("gold_trophy" as ItemId)).toStrictEqual([{ level: 3, type: "renown" }]);
  });
});

const unknownLetterGateFixture = () => {
  const fiddle = makeFiddle({
    letters: {
      conditional_letter: {
        items: [{ item_name: "gift" }, { recipe_scroll: "soup" }],
        requirements: { completed_quest: "repair", new_gate: { marker: true } },
      },
    },
  });
  return fiddle;
};
const collectUnknownGateLetterSources = () => {
  const fiddle = unknownLetterGateFixture();
  const diagnostics = new PipelineDiagnostics();
  const items = new SourceAccumulator("items");
  const recipeSources = new SourceAccumulator("recipes");
  collectRewardSourcesImpl(
    fiddle,
    {
      accumulator: items,
      animalCosmeticAccumulator: new AnimalCosmeticSourceAccumulator(),
      cosmeticAccumulator: new SourceAccumulator("cosmetics"),
      petCosmeticAccumulator: new SourceAccumulator("petCosmetics"),
      recipes: {
        diagnostics,
        knownRecipeIds: new Set(["soup"]),
        recipeIdByItemId: new Map([["soup", "soup" as RecipeId]]),
        sources: recipeSources,
      },
    },
    createRequirementContext({}),
  );
  const itemSources = items.get("gift" as ItemId);
  return { diagnostics, itemSources, recipeSources };
};

describe("collectRewardSources: letter rewards: unknown gates & triggers", () => {
  it("preserves an added unknown gate beside a recognized trigger for items and recipe scrolls", () => {
    const { diagnostics, recipeSources, itemSources } = collectUnknownGateLetterSources();

    expect(itemSources).toStrictEqual(recipeSources.get("soup" as RecipeId));
    expect(itemSources).toHaveLength(1);
    expect(JSON.stringify(itemSources[0])).toContain('"questId":"repair"');
    expect(JSON.stringify(itemSources[0])).toContain('"new_gate"');
    expect(() => {
      diagnostics.validate();
    }).not.toThrow();
  });

  it("rejects an unsupported trigger without inventing a source", () => {
    const fiddle = makeFiddle({
      letters: {
        unknown_letter: {
          items: [{ item_name: "gift" }],
          requirements: { mystery_trigger: true },
        },
      },
    });
    const diagnostics = new PipelineDiagnostics();
    const items = new SourceAccumulator("items");
    collectRewardSourcesImpl(
      fiddle,
      {
        accumulator: items,
        animalCosmeticAccumulator: new AnimalCosmeticSourceAccumulator(),
        cosmeticAccumulator: new SourceAccumulator("cosmetics"),
        petCosmeticAccumulator: new SourceAccumulator("petCosmetics"),
        recipes: {
          diagnostics,
          knownRecipeIds: new Set(),
          recipeIdByItemId: new Map(),
          sources: new SourceAccumulator("recipes"),
        },
      },
      createRequirementContext({}),
    );

    expect(items.get("gift" as ItemId)).toStrictEqual([]);
    expect(() => {
      diagnostics.validate();
    }).toThrow("letter-without-trigger");
  });

  it("routes a recipe scroll away from item sources", () => {
    const fiddle = makeFiddle({
      letters: {
        baked_potato_recipe: {
          items: [{ recipe_scroll: "baked_potato" }],
          requirements: { shipped_item: "potato" },
          villager: "nora",
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("baked_potato" as ItemId)).toStrictEqual([]);
  });

  it("adds a letter source for donated_item trigger", () => {
    const fiddle = makeFiddle({
      letters: {
        mushroom_stew: {
          items: [{ recipe_scroll: "miners_mushroom_stew" }],
          requirements: { donated_item: "upper_mines_mushroom" },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("miners_mushroom_stew" as ItemId)).toStrictEqual([]);
  });
});

const makeFestivalLetterFiddle = (reachedDate: Readonly<Record<string, unknown>>) =>
  makeFiddle({
    festivals: { shooting_star: { date: { day: 28, season: "summer" } } },
    letters: {
      shooting_star_morning_letter: {
        items: [{ count: 1, item_name: "gift_box" }],
        requirements: { reached_date: reachedDate },
      },
    },
  });

describe("collectRewardSources: letter rewards: date, spouse, & world facts", () => {
  it("adds a letter source for reached_date trigger", () => {
    const fiddle = makeFiddle({
      letters: {
        spring_letter: {
          items: [{ count: 1, item_name: "gift_box" }],
          requirements: { reached_date: { day: 5, season: "spring" } },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("gift_box" as ItemId)).toStrictEqual([
      {
        triggerDate: { day: 5, season: "spring" },
        type: "reach_day",
      },
    ]);
  });

  it("points the Shooting Star letter at the festival’s date", () => {
    const acc = new SourceAccumulator("items");
    collectRewardSources(makeFestivalLetterFiddle({ day: 28, season: "summer" }), acc);

    expect(acc.get("gift_box" as ItemId)).toStrictEqual([
      { festivalId: "shooting_star", type: "reach_day" },
    ]);
  });

  it.each([
    { day: 27, season: "summer" },
    { day: 28, season: "summer", year: 1 },
  ])("rejects a Shooting Star letter dated %j", (reachedDate) => {
    expect(() => {
      collectRewardSources(makeFestivalLetterFiddle(reachedDate), new SourceAccumulator("items"));
    }).toThrow(/date differs from festival "shooting_star"/u);
  });

  it("classifies every item in an is_spouse letter as a spouseGift source", () => {
    const fiddle = makeFiddle({
      letters: {
        wedding_gifts_juniper: {
          items: [
            { count: 1, item_name: "juniper_desk" },
            { count: 1, item_name: "dozy_pet_bed" },
          ],
          requirements: { is_spouse: "juniper" },
        },
        wedding_gifts_valen: {
          items: [{ count: 1, item_name: "valen_workstation" }],
          requirements: { is_spouse: "valen" },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("juniper_desk" as ItemId)).toStrictEqual([
      { type: "spouseGift", villagerId: "juniper" },
    ]);
    expect(acc.get("dozy_pet_bed" as ItemId)).toStrictEqual([
      { type: "spouseGift", villagerId: "juniper" },
    ]);
    expect(acc.get("valen_workstation" as ItemId)).toStrictEqual([
      { type: "spouseGift", villagerId: "valen" },
    ]);
  });

  it("preserves a world-fact letter condition without inventing a date", () => {
    const fiddle = makeFiddle({
      letters: {
        adeline_reward: {
          items: [
            { count: 25, item_name: "basic_wood" },
            { count: 25, item_name: "ore_stone" },
          ],
          requirements: { world_fact_is: { adeline_4h_materials: true } },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    const source = {
      availability: {
        predicate: "world_fact_is",
        type: "gamePredicate",
        value: { adeline_4h_materials: true },
      },
      letterId: "adeline_reward",
      trigger: "condition",
      type: "letter",
    };

    expect(acc.get("basic_wood" as ItemId)).toStrictEqual([source]);
    expect(acc.get("ore_stone" as ItemId)).toStrictEqual([source]);
  });

  it("skips letters with empty items array", () => {
    const fiddle = makeFiddle({
      letters: {
        empty_letter: {
          items: [],
          requirements: { reached_date: { day: 1, season: "spring" } },
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.entries()).toHaveLength(0);
  });
});

describe("collectRewardSources: museum donation rewards", () => {
  it("adds museum_donation sources at sequential set counts", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          rewards: [
            { entries: [{ item: "treasure_box_wood" }, { cosmetic: "head_explorer_hat" }] },
            { entries: [{ item: "treasure_box_copper" }] },
          ],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    const cosmetics = new SourceAccumulator("cosmetics");
    collectRewardSources(fiddle, acc, cosmetics);

    expect(acc.get("treasure_box_wood" as ItemId)).toStrictEqual([
      { setCount: 1, type: "museum_donation", wingId: "archaeology" },
    ]);
    expect(cosmetics.get("head_explorer_hat" as CosmeticId)).toStrictEqual([
      { setCount: 1, type: "museum_donation", wingId: "archaeology" },
    ]);
    expect(acc.get("treasure_box_copper" as ItemId)).toStrictEqual([
      { setCount: 2, type: "museum_donation", wingId: "archaeology" },
    ]);
  });

  it("skips crafting_scroll and recipe_scroll entries", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          rewards: [
            {
              entries: [{ item: "explorer_bed" }, { crafting_scroll: "explorer_bed" }],
            },
          ],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    const all = acc.entries();

    expect(all).toHaveLength(1);
    expect(all[0][0]).toBe("explorer_bed");
  });

  it("handles multiple wings", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          rewards: [{ entries: [{ item: "arch_reward" }] }],
        },
        fish: {
          rewards: [{ entries: [{ item: "fish_reward" }] }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("arch_reward" as ItemId)).toStrictEqual([
      { setCount: 1, type: "museum_donation", wingId: "archaeology" },
    ]);
    expect(acc.get("fish_reward" as ItemId)).toStrictEqual([
      { setCount: 1, type: "museum_donation", wingId: "fish" },
    ]);
  });
});

describe("collectRewardSources: proposal sources (10-heart items)", () => {
  it("adds proposal sources from _ten_hearts cutscenes", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        adeline_ten_hearts: {
          given_items: [{ item_id: "adelines_lifetime_planner" }],
          romantic_choice_warning: "adeline",
        },
        balor_ten_hearts: {
          given_items: [{ item_id: "balors_polished_gem" }],
          romantic_choice_warning: "balor",
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("adelines_lifetime_planner" as ItemId)).toStrictEqual([
      { type: "proposal", villagerId: "adeline" },
    ]);
    expect(acc.get("balors_polished_gem" as ItemId)).toStrictEqual([
      { type: "proposal", villagerId: "balor" },
    ]);
  });

  it("does not match non-ten-heart cutscenes", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        some_other_scene: {
          given_items: [{ item_id: "random_item" }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("random_item" as ItemId)).toStrictEqual([]);
  });
});

describe("collectRewardSources: date sources", () => {
  it("adds date sources for photo items", () => {
    const fiddle = makeFiddle({
      dates: {
        deep_woods_picnic: {
          photo_item: "date_photo_deep_woods",
        },
        inn_meal: {
          photo_item: "date_photo_inn",
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("date_photo_inn" as ItemId)).toStrictEqual([
      { dateId: "inn_meal", type: "date" },
    ]);
    expect(acc.get("date_photo_deep_woods" as ItemId)).toStrictEqual([
      { dateId: "deep_woods_picnic", type: "date" },
    ]);
  });

  it("skips default and placeholder photo items", () => {
    const fiddle = makeFiddle({
      dates: {
        default: {
          photo_item: "<n/a>",
        },
        no_photo: {
          photo_item: "<n/a>",
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.entries()).toHaveLength(0);
  });
});

describe("collectRewardSources: engagement and wedding sources", () => {
  it("adds engagement source for engagement_tutorial given items", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        engagement_tutorial: {
          given_items: [{ item_id: "engagement_ring_recipe_scroll" }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("engagement_ring_recipe_scroll" as ItemId)).toStrictEqual([
      { type: "engagement" },
    ]);
  });

  it("handles wedding cutscene with no given items", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        wedding: {},
      },
    });

    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.entries()).toHaveLength(0);
  });
});

describe("collectRewardSources: chicken statue loot", () => {
  it("records item rewards at each roll's price", () => {
    const fiddle = makeFiddle({
      chicken_statue: {
        common: { large_roll: [{ count: 10, item: "golden_fence" }], small_roll: [] },
        legendary: { large_roll: [{ item: "large_barn_gold_blueprint" }], small_roll: [] },
        rare: { large_roll: [], small_roll: [{ count: 3, item: "egg" }] },
      },
      misc: { chicken_statue: { high_price: 50, low_price: 10 } },
    });
    const acc = new SourceAccumulator("items");
    collectRewardSources(fiddle, acc);

    expect(acc.get("golden_fence" as ItemId)).toStrictEqual([{ cost: 50, type: "chicken_statue" }]);
    expect(acc.get("large_barn_gold_blueprint" as ItemId)).toStrictEqual([
      { cost: 50, type: "chicken_statue" },
    ]);
    expect(acc.get("egg" as ItemId)).toStrictEqual([{ cost: 10, type: "chicken_statue" }]);
  });
});
