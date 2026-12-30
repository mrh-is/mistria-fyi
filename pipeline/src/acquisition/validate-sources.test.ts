import { assert, describe, expect, it } from "vitest";

import type { Source } from "#lib/types/acquisition.js";

import { makeFiddle } from "../test-helpers.js";
import { getExcludedCosmeticIds } from "./exclusions.js";
import { AcquisitionReferenceIndex } from "./reference-index.js";
import { SourceAccumulator } from "./source-accumulator.js";
import { validateAcquisitionSources } from "./validate-sources.js";
import type { AcquisitionSourceAssembly } from "./validate-sources.js";
import { AcquisitionSourceValidationError } from "./validation/diagnostics.js";

describe("validateAcquisitionSources: quest gates & source types", () => {
  it("validates item references in quest start conditions", () => {
    const trackerData = {
      quests: {
        story: {
          example: {
            sources: [],
            startCondition: { itemId: "unknown_item", type: "itemAcquired" },
          },
        },
      },
    };
    const references = AcquisitionReferenceIndex.from({ emitted: { quests: trackerData.quests } });

    expect(captureDiagnostics(trackerData, references)).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldPath: "quests.story.example.startCondition.itemId",
          kind: "unresolved-reference",
        }),
      ]),
    );
  });

  it("rejects a table-excluded cosmetic reintroduced after extraction", () => {
    const trackerData = { cosmetics: { head_flower_hat: { sources: [{ type: "default" }] } } };
    const references = AcquisitionReferenceIndex.from({
      emitted: { cosmetics: trackerData.cosmetics },
      excluded: { cosmetics: getExcludedCosmeticIds(makeFiddle()) },
    });

    expect(captureDiagnostics(trackerData, references)).toStrictEqual([
      expect.objectContaining({
        fieldPath: "cosmetics.head_flower_hat",
        kind: "excluded-id-reference",
      }),
    ]);
  });

  it.each(["mine", "mines_chest", "mines_dig_site"])(
    "rejects a %s source without biomeId",
    (type) => {
      const trackerData = {
        cosmetics: {},
        items: { void_herb: { sources: [{ type }] } },
        recipes: {},
      };
      const references = AcquisitionReferenceIndex.from({
        emitted: { items: trackerData.items },
      });

      expect(() => {
        validateAcquisitionSources(assembly(trackerData), references);
      }).toThrow("items.void_herb.sources[0].biomeId");
    },
  );

  it("allows mine_fish without biomeId", () => {
    const trackerData = {
      cosmetics: {},
      items: { cave_fish: { sources: [{ type: "mine_fish" }] } },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({ emitted: { items: trackerData.items } });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });

  it.each([
    { cost: 10, type: "chicken_statue" },
    { type: "chicken_statue", unlockCondition: "breed_all_chicken_tiers" },
  ])("accepts a valid Chicken Statue source variant", (source) => {
    const trackerData = {
      cosmetics: {},
      items: { reward: { sources: [source] } },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({ emitted: { items: trackerData.items } });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });

  it.each([
    { type: "chicken_statue" },
    { cost: 10, type: "chicken_statue", unlockCondition: "breed_all_chicken_tiers" },
    { type: "chicken_statue", unlockCondition: "unknown" },
  ])("rejects an invalid Chicken Statue source variant", (source) => {
    const trackerData = {
      cosmetics: {},
      items: { reward: { sources: [source] } },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({ emitted: { items: trackerData.items } });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).toThrow(AcquisitionSourceValidationError);
  });

  it("accepts a Horse Statue source on a mount appearance", () => {
    const source = { cost: 100, questId: "known_quest", type: "horse_statue" };
    const trackerData = { mount: { appearances: { mistmare: { sources: [source] } }, perks: {} } };
    const references = AcquisitionReferenceIndex.from({
      native: { quests: ["known_quest"] },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });

  it("accepts a Horse Statue source naming the mount a perk needs", () => {
    const source = { cost: 200, mountAppearanceId: "mistmare", type: "horse_statue" };
    const trackerData = {
      mount: { appearances: {}, perks: { horsepower: { sources: [source] } } },
    };
    const references = AcquisitionReferenceIndex.from({
      native: { mountAppearances: ["mistmare"] },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });
});

describe("validateAcquisitionSources: references by source type", () => {
  it.each([
    {
      name: "an unknown mount appearance",
      source: { cost: 200, mountAppearanceId: "unknown_mount", type: "horse_statue" },
    },
    {
      name: "both a quest & a mount appearance",
      source: {
        cost: 200,
        mountAppearanceId: "mistmare",
        questId: "known_quest",
        type: "horse_statue",
      },
    },
  ])("rejects a mount perk's Horse Statue source with $name", ({ source }) => {
    const trackerData = {
      mount: { appearances: {}, perks: { horsepower: { sources: [source] } } },
    };
    const references = AcquisitionReferenceIndex.from({
      native: { mountAppearances: ["mistmare"], quests: ["known_quest"] },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).toThrow(AcquisitionSourceValidationError);
  });

  it.each([
    { name: "missing questId", source: { cost: 100, type: "horse_statue" } },
    { name: "missing cost", source: { questId: "known_quest", type: "horse_statue" } },
    {
      name: "unknown quest",
      source: { cost: 100, questId: "unknown_quest", type: "horse_statue" },
    },
  ])("rejects a Horse Statue source with $name", ({ source }) => {
    const trackerData = { mount: { appearances: { mistmare: { sources: [source] } }, perks: {} } };
    const references = AcquisitionReferenceIndex.from({
      native: { quests: ["known_quest"] },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).toThrow(AcquisitionSourceValidationError);
  });

  it.each([
    { bundleItemId: "bundle", storeId: "general", type: "scroll_bundle" },
    { storeId: "general", type: "upgrade", upgradeId: "stairs" },
  ])("accepts a valid $type source", (source) => {
    const trackerData = {
      cosmetics: {},
      items: { bundle: { sources: [{ type: "default" }] }, reward: { sources: [source] } },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items: trackerData.items },
      native: { stores: { general: {} } },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });

  it.each([
    [
      { bundleItemId: "Chess Piece Scroll Bundle", storeId: "general", type: "scroll_bundle" },
      'Unknown item ID "Chess Piece Scroll Bundle"',
    ],
    [{ storeId: "general", type: "upgrade", upgradeId: "House Stairs" }, "Expected an upgrade id"],
  ])("rejects a $type source naming its target by English label", (source, message) => {
    const trackerData = {
      cosmetics: {},
      items: { reward: { sources: [source] } },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items: trackerData.items },
      native: { stores: { general: {} } },
    });

    expect(
      captureDiagnostics(trackerData, references).map((diagnostic) => diagnostic.message),
    ).toContain(message);
  });

  it("accepts an assembled fixture with emitted and non-emitted native references", () => {
    const trackerData = {
      almanac: {},
      cosmetics: { hat: { sources: [{ type: "default" }] } },
      items: {
        catch: {
          sources: [
            { activityId: "contest", festivalId: "spring_festival", type: "festival_activity" },
            { stationId: "forge", type: "station" },
            { locationIds: ["farm"], type: "forage" },
            { type: "fish", waterTypes: ["river"] },
            { monsterId: "slime", type: "monster" },
            { questId: "story_quest", trigger: "completion", type: "quest" },
          ],
        },
      },
      museum: {},
      recipes: { catch_recipe: { sources: [{ type: "default" }] } },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        festivals: { spring_festival: {} },
        items: trackerData.items,
        quests: { story: { story_quest: { name: "Story quest" } } },
        recipes: trackerData.recipes,
      },
      native: {
        activities: ["contest"],
        locations: ["farm"],
        monsters: ["slime"],
        stations: ["forge"],
        waterTypes: ["river"],
      },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });
});

describe("validateAcquisitionSources: availability fields: typed fields", () => {
  it("rejects a raw native quest group as questType", () => {
    const trackerData = {
      cosmetics: {},
      items: {
        scroll: {
          sources: [
            {
              questId: "story_quest",
              questType: "story_quests",
              trigger: "completion",
              type: "quest",
            },
          ],
        },
      },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items: trackerData.items },
      native: { questTypes: ["story"], quests: ["story_quest"] },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).toThrow('Unknown quest type ID "story_quests"');
  });

  it("validates branded references nested in availability conditions", () => {
    const trackerData = {
      cosmetics: {},
      items: {
        gated_item: {
          sources: [
            {
              availability: { level: 4, type: "heartLevel", villagerId: "missing_villager" },
              storeId: "general",
              type: "store",
            },
          ],
        },
      },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items: trackerData.items, stores: { general: {} } },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).toThrow('Unknown villager ID "missing_villager"');
  });

  it("rejects unexpected fields on every availability variant", () => {
    const conditions = [
      { conditions: [], type: "all" },
      { conditions: [], type: "any" },
      { condition: { type: "always" }, type: "not" },
      { type: "always" },
      { predicate: "native_flag", type: "gamePredicate", value: true },
      { level: 4, type: "heartLevel", villagerId: "villager" },
      { floor: 20, type: "mineFloor" },
      { perkId: "perk", type: "perkUnlocked" },
      { questId: "quest", state: "completed", type: "quest" },
      { seasons: ["spring"], type: "season" },
      { level: 8, skillId: "skill", type: "skillLevel" },
      { end: 1200, start: 600, type: "time" },
      { type: "weather", weathers: ["calm"] },
    ];
    const items = Object.fromEntries(
      conditions.map((condition, index) => [
        `item_${String(index).padStart(2, "0")}`,
        {
          sources: [
            {
              availability: { ...condition, extra: undefined },
              storeId: "general",
              type: "store",
            },
          ],
        },
      ]),
    );
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        items,
        perks: { perk: {} },
        quests: { quest: { name: "Quest" } },
        skills: { skill: {} },
        stores: { general: {} },
        villagers: { villager: {} },
      },
    });

    const diagnostics = captureDiagnostics({ cosmetics: {}, items, recipes: {} }, references);

    expect(diagnostics).toHaveLength(conditions.length);
    expect(diagnostics.map(({ fieldPath, message }) => ({ fieldPath, message }))).toStrictEqual(
      conditions.map((condition, index) => ({
        fieldPath: `items.item_${String(index).padStart(2, "0")}.sources[0].availability.extra`,
        message: `Unexpected field for ${condition.type} availability`,
      })),
    );
  });
});

describe("validateAcquisitionSources: availability fields: non-JSON properties", () => {
  it("rejects non-enumerable availability fields that disappear from JSON", () => {
    const availability: Record<string, unknown> = {};
    Object.defineProperty(availability, "type", { value: "always" });
    const items = {
      hidden_type: {
        sources: [{ availability, storeId: "general", type: "store" }],
      },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items, stores: { general: {} } },
    });

    expect(captureDiagnostics({ cosmetics: {}, items, recipes: {} }, references)).toStrictEqual([
      {
        fieldPath: "items.hidden_type.sources[0].availability.type",
        kind: "malformed-payload",
        message: "Expected an enumerable data property",
        targetId: "hidden_type",
      },
    ]);
  });

  it("rejects accessor-backed availability fields without executing getters", () => {
    let getterCalls = 0;
    const availability: Record<string, unknown> = {
      predicate: "native_flag",
      type: "gamePredicate",
    };
    Object.defineProperty(availability, "value", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return true;
      },
    });
    const items = {
      accessor_value: {
        sources: [{ availability, storeId: "general", type: "store" }],
      },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items, stores: { general: {} } },
    });

    expect(captureDiagnostics({ cosmetics: {}, items, recipes: {} }, references)).toStrictEqual([
      {
        fieldPath: "items.accessor_value.sources[0].availability.value",
        kind: "malformed-payload",
        message: "Expected a data property",
        targetId: "accessor_value",
      },
    ]);
    expect(getterCalls).toBe(0);
  });
});

const createArraysWithObservablePrototype = (inheritedCalls: {
  every: number;
  forEach: number;
}) => {
  const customArrayPrototype = {};
  Object.setPrototypeOf(customArrayPrototype, Array.prototype);
  Object.defineProperties(customArrayPrototype, {
    every: {
      get() {
        inheritedCalls.every += 1;
        return Array.prototype.every;
      },
    },
    forEach: {
      get() {
        inheritedCalls.forEach += 1;
        return Array.prototype.forEach;
      },
    },
  });
  const conditions: unknown[] = [{ type: "always" }];
  const predicateValue: unknown[] = [true];
  Object.setPrototypeOf(conditions, customArrayPrototype);
  Object.setPrototypeOf(predicateValue, customArrayPrototype);
  return { conditions, predicateValue };
};
const captureArrayValidationError = (
  items: {
    custom_conditions: {
      sources: {
        availability: { conditions: unknown[]; type: string };
        storeId: string;
        type: string;
      }[];
    };
    custom_predicate: {
      sources: {
        availability: { predicate: string; type: string; value: unknown[] };
        storeId: string;
        type: string;
      }[];
    };
  },
  references: AcquisitionReferenceIndex,
) => {
  let validationError: unknown;
  try {
    validateAcquisitionSources(assembly({ items }), references);
  } catch (error) {
    validationError = error;
  }
  return validationError;
};

describe("validateAcquisitionSources: availability arrays: array prototypes", () => {
  it("rejects null-prototype nested arrays with deterministic diagnostics", () => {
    const conditions: unknown[] = [{ type: "always" }];
    const predicateValue: unknown[] = [true];
    Object.setPrototypeOf(conditions, null);
    Object.setPrototypeOf(predicateValue, null);
    const items = {
      null_conditions: {
        sources: [
          {
            availability: { conditions, type: "all" },
            storeId: "general",
            type: "store",
          },
        ],
      },
      null_predicate: {
        sources: [
          {
            availability: {
              predicate: "native_flag",
              type: "gamePredicate",
              value: predicateValue,
            },
            storeId: "general",
            type: "store",
          },
        ],
      },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items, stores: { general: {} } },
    });

    expect(captureDiagnostics({ cosmetics: {}, items, recipes: {} }, references)).toStrictEqual([
      {
        fieldPath: "items.null_conditions.sources[0].availability.conditions",
        kind: "malformed-payload",
        message: "Expected a dense JSON array of availability conditions",
        targetId: "null_conditions",
      },
      {
        fieldPath: "items.null_predicate.sources[0].availability.value",
        kind: "malformed-payload",
        message: "Expected a JSON value",
        targetId: "null_predicate",
      },
    ]);
  });

  it("rejects custom-prototype nested arrays without executing inherited methods", () => {
    const inheritedCalls = { every: 0, forEach: 0 };
    const { conditions, predicateValue } = createArraysWithObservablePrototype(inheritedCalls);
    const items = {
      custom_conditions: {
        sources: [
          {
            availability: { conditions, type: "all" },
            storeId: "general",
            type: "store",
          },
        ],
      },
      custom_predicate: {
        sources: [
          {
            availability: {
              predicate: "native_flag",
              type: "gamePredicate",
              value: predicateValue,
            },
            storeId: "general",
            type: "store",
          },
        ],
      },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items, stores: { general: {} } },
    });
    const validationError = captureArrayValidationError(items, references);

    expect(inheritedCalls).toStrictEqual({ every: 0, forEach: 0 });

    assert.instanceOf(validationError, AcquisitionSourceValidationError);

    expect(validationError.diagnostics).toStrictEqual([
      {
        fieldPath: "items.custom_conditions.sources[0].availability.conditions",
        kind: "malformed-payload",
        message: "Expected a dense JSON array of availability conditions",
        targetId: "custom_conditions",
      },
      {
        fieldPath: "items.custom_predicate.sources[0].availability.value",
        kind: "malformed-payload",
        message: "Expected a JSON value",
        targetId: "custom_predicate",
      },
    ]);
  });
});

describe("validateAcquisitionSources: availability arrays: invalid season & weather members", () => {
  it("rejects invalid season and weather members and non-JSON condition arrays", () => {
    const sparseConditions: unknown[] = [];
    sparseConditions.length = 1;
    const items = {
      invalid_array: {
        sources: [
          {
            availability: { conditions: sparseConditions, type: "all" },
            storeId: "general",
            type: "store",
          },
        ],
      },
      invalid_season: {
        sources: [
          {
            availability: { seasons: ["monsoon"], type: "season" },
            storeId: "general",
            type: "store",
          },
        ],
      },
      invalid_weather: {
        sources: [
          {
            availability: { type: "weather", weathers: ["sunny"] },
            storeId: "general",
            type: "store",
          },
        ],
      },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: { items, stores: { general: {} } },
    });

    expect(captureDiagnostics({ cosmetics: {}, items, recipes: {} }, references)).toStrictEqual([
      {
        fieldPath: "items.invalid_array.sources[0].availability.conditions",
        kind: "malformed-payload",
        message: "Expected a dense JSON array of availability conditions",
        targetId: "invalid_array",
      },
      {
        fieldPath: "items.invalid_season.sources[0].availability.seasons[0]",
        kind: "malformed-payload",
        message: 'Unknown season "monsoon"',
        targetId: "invalid_season",
      },
      {
        fieldPath: "items.invalid_weather.sources[0].availability.weathers[0]",
        kind: "malformed-payload",
        message: 'Unknown weather "sunny"',
        targetId: "invalid_weather",
      },
    ]);
  });
});

describe("validateAcquisitionSources: recipe sources & diagnostic provenance", () => {
  it("aggregates malformed recipe source collections without throwing a native error", () => {
    const recipes = { malformed_recipe: { sources: null } };
    const references = AcquisitionReferenceIndex.from({ emitted: { recipes } });

    expect(captureDiagnostics({ cosmetics: {}, items: {}, recipes }, references)).toStrictEqual([
      {
        fieldPath: "recipes.malformed_recipe.sources",
        kind: "malformed-payload",
        message: "Expected an array of acquisition sources",
        targetId: "malformed_recipe",
      },
    ]);
  });

  it("keeps provenance entry-specific when one source object is reused", () => {
    const sharedSource = {
      availability: { predicate: "native_flag", type: "gamePredicate", value: undefined },
      storeId: "general",
      type: "store",
    } as unknown as Source;
    const items = new SourceAccumulator("items");
    const cosmetics = new SourceAccumulator("cosmetics");
    items.add("shared" as never, sharedSource, {
      fieldPath: "items.stock[0]",
      sourcePath: "fiddle/items.toml",
    });
    cosmetics.add("shared" as never, sharedSource, {
      fieldPath: "cosmetics.stock[0]",
      sourcePath: "fiddle/cosmetics.toml",
    });
    const trackerData = {
      cosmetics: { shared: { sources: cosmetics.get("shared" as never) } },
      items: { shared: { sources: items.get("shared" as never) } },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        items: trackerData.items,
        stores: { general: {} },
      },
    });

    expect(
      captureDiagnostics(trackerData, references).map(
        ({ fieldPath, sourceFieldPath, sourcePath }) => ({
          fieldPath,
          sourceFieldPath,
          sourcePath,
        }),
      ),
    ).toStrictEqual([
      {
        fieldPath: "cosmetics.shared.sources[0].availability.value",
        sourceFieldPath: "cosmetics.stock[0]",
        sourcePath: "fiddle/cosmetics.toml",
      },
      {
        fieldPath: "items.shared.sources[0].availability.value",
        sourceFieldPath: "items.stock[0]",
        sourcePath: "fiddle/items.toml",
      },
    ]);
  });

  it("emits missing-source for a recipe with no acquisition sources", () => {
    const trackerData = {
      almanac: {},
      cosmetics: {},
      items: {},
      museum: {},
      recipes: { orphan_recipe: { sources: [] } },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        items: trackerData.items,
        recipes: trackerData.recipes,
      },
    });

    expect(captureDiagnostics(trackerData, references)).toStrictEqual([
      {
        fieldPath: "recipes.orphan_recipe.sources",
        kind: "missing-source",
        message: 'Recipe "orphan_recipe" has no acquisition sources',
        targetId: "orphan_recipe",
      },
    ]);
  });
});

describe("validateAcquisitionSources: aggregate diagnostics", () => {
  it("aggregates deterministic diagnostics with field paths and source provenance", () => {
    const malformedSource = {
      availability: { predicate: "native_flag", type: "gamePredicate", value: undefined },
      storeId: "general",
      type: "store",
    } as unknown as Source;
    const accumulator = new SourceAccumulator("items");
    accumulator.add("malformed" as never, malformedSource, {
      fieldPath: "shops.general.stock[2]",
      sourcePath: "fiddle/shops.toml",
    });

    const trackerData = {
      almanac: {},
      cosmetics: { empty_cosmetic: { sources: [] } },
      items: {
        excluded_reference: {
          sources: [{ triggerItemId: "debug_item", type: "donate_item" }],
        },
        malformed: { sources: accumulator.get("malformed" as never) },
        missing_item: { sources: [] },
      },
      museum: {},
      recipes: {
        cycle_a: {
          sources: [{ recipeId: "cycle_b", type: "recipe" }],
        },
        cycle_b: {
          sources: [{ recipeId: "cycle_a", type: "recipe" }],
        },
        unresolved: {
          sources: [{ recipeId: "missing_recipe", type: "recipe" }],
        },
      },
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        items: trackerData.items,
        recipes: trackerData.recipes,
        stores: { general: {} },
      },
      excluded: { items: ["debug_item"] },
    });

    expect(captureDiagnostics(trackerData, references)).toStrictEqual([
      {
        fieldPath: "cosmetics.empty_cosmetic.sources",
        kind: "missing-source",
        message: 'Cosmetic "empty_cosmetic" has no acquisition sources',
        targetId: "empty_cosmetic",
      },
      {
        fieldPath: "items.missing_item.sources",
        kind: "missing-source",
        message: 'Item "missing_item" has no acquisition sources',
        targetId: "missing_item",
      },
      {
        fieldPath: "items.malformed.sources[0].availability.value",
        kind: "malformed-payload",
        message: "Expected a JSON value",
        sourceFieldPath: "shops.general.stock[2]",
        sourcePath: "fiddle/shops.toml",
        targetId: "malformed",
      },
      {
        fieldPath: "recipes.unresolved.sources[0].recipeId",
        kind: "unresolved-reference",
        message: 'Unknown recipe ID "missing_recipe"',
        targetId: "unresolved",
      },
      {
        fieldPath: "items.excluded_reference.sources[0].triggerItemId",
        kind: "excluded-id-reference",
        message: 'Excluded item ID "debug_item" is still referenced',
        targetId: "excluded_reference",
      },
      {
        fieldPath: "recipes.cycle_a.sources",
        kind: "recipe-cycle",
        message: "Recipe source cycle: cycle_a -> cycle_b -> cycle_a",
        targetId: "cycle_a",
      },
    ]);
  });
});

describe("validateAcquisitionSources: fetch quest references", () => {
  it("validates fetch quest itemId references against emitted items", () => {
    const trackerData = {
      cosmetics: {},
      items: { wild_berries: { sources: [{ type: "default" }] } },
      quests: {
        fetch: {
          meet_juniper: { itemId: "nonexistent_item", sources: [], villager: "juniper" },
        },
      },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        items: trackerData.items,
        recipes: trackerData.recipes,
      },
      native: { villagers: { juniper: {} } },
    });

    const diagnostics = captureDiagnostics(trackerData, references);

    expect(diagnostics).toContainEqual({
      fieldPath: "quests.fetch.meet_juniper.itemId",
      kind: "unresolved-reference",
      message: 'Unknown item ID "nonexistent_item"',
      targetId: "meet_juniper",
    });
  });

  it("validates fetch quest villager references against known Villagers", () => {
    const trackerData = {
      cosmetics: {},
      items: { wild_berries: { sources: [{ type: "default" }] } },
      quests: {
        fetch: {
          meet_juniper: {
            itemId: "wild_berries",
            sources: [],
            villager: "nonexistent_villager",
          },
        },
      },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        items: trackerData.items,
        recipes: trackerData.recipes,
      },
    });

    const diagnostics = captureDiagnostics(trackerData, references);

    expect(diagnostics).toContainEqual({
      fieldPath: "quests.fetch.meet_juniper.villager",
      kind: "unresolved-reference",
      message: 'Unknown villager ID "nonexistent_villager"',
      targetId: "meet_juniper",
    });
  });

  it("accepts fetch quests with valid item and Villager references", () => {
    const trackerData = {
      cosmetics: {},
      items: { wild_berries: { sources: [{ type: "default" }] } },
      quests: {
        fetch: {
          meet_juniper: { itemId: "wild_berries", sources: [], villager: "juniper" },
        },
      },
      recipes: {},
    };
    const references = AcquisitionReferenceIndex.from({
      emitted: {
        cosmetics: trackerData.cosmetics,
        items: trackerData.items,
        recipes: trackerData.recipes,
      },
      native: { quests: trackerData.quests, villagers: { juniper: {} } },
    });

    expect(() => {
      validateAcquisitionSources(assembly(trackerData), references);
    }).not.toThrow();
  });
});

/**
 * Completes a partial fixture with empty collections. Fixtures are deliberately loose: the
 * validator exists to reject payloads the `TrackerData` type cannot rule out at runtime.
 */
const assembly = (partial: Record<string, unknown>): AcquisitionSourceAssembly =>
  ({
    almanac: {},
    animals: {},
    categoryVisibility: {},
    cosmetics: {},
    items: {},
    mines: { biomes: [], spells: {} },
    mount: { appearances: {}, perks: {} },
    museum: {},
    perkTierLevels: [1, 15, 30, 45, 60],
    pets: { cosmetics: {}, skins: {} },
    quests: {},
    recipes: {},
    renown: { rewards: [], townRanks: [] },
    skills: {},
    stores: {},
    villagers: {},
    ...partial,
  }) as unknown as AcquisitionSourceAssembly;

const captureDiagnostics = (
  trackerData: Record<string, unknown>,
  references: AcquisitionReferenceIndex,
): AcquisitionSourceValidationError["diagnostics"] => {
  try {
    validateAcquisitionSources(assembly(trackerData), references);

    expect.unreachable("validation should fail");
  } catch (error) {
    assert.instanceOf(error, AcquisitionSourceValidationError);
    return error.diagnostics;
  }
};

const assembledReferenceCases = [
  {
    expected: {
      fieldPath: "almanac.cooking.visibility.questId",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "missing_quest"',
    },
    name: "an unknown almanac section unlock quest",
    path: ["almanac", "cooking", "visibility"],
    value: { questId: "missing_quest", type: "questCompleted" },
  },
  {
    expected: {
      fieldPath: "almanac.cooking.items[0].itemIds[0]",
      kind: "unresolved-reference",
      message: 'Unknown item ID "missing_item"',
    },
    name: "an unknown almanac item",
    path: ["almanac", "cooking", "items"],
    value: [{ itemIds: ["missing_item"], recipeId: "berry_tart" }],
  },
  {
    expected: {
      fieldPath: "almanac.cooking.items[0].recipeId",
      kind: "unresolved-reference",
      message: 'Unknown recipe ID "missing_recipe"',
    },
    name: "an unknown almanac recipe",
    path: ["almanac", "cooking", "items"],
    value: [{ itemIds: ["wild_berries"], recipeId: "missing_recipe" }],
  },
  {
    expected: {
      fieldPath: "almanac.cooking.items[0].itemIds[0]",
      kind: "malformed-payload",
      message: "Expected a string item ID",
    },
    name: "a non-string almanac item ID",
    path: ["almanac", "cooking", "items"],
    value: [{ itemIds: [7] }],
  },
  {
    expected: {
      fieldPath: "almanac.cooking.items[0]",
      kind: "malformed-payload",
      message: "Expected an object",
    },
    name: "the old string-array almanac shape",
    path: ["almanac", "cooking", "items"],
    value: ["wild_berries"],
  },
  {
    expected: {
      fieldPath: "almanac.forage.items[0].itemIds",
      kind: "malformed-payload",
      message: "Expected at least one ID",
    },
    name: "an almanac entry without members",
    path: ["almanac", "forage", "items"],
    value: [{ itemIds: [] }],
  },
  {
    expected: {
      fieldPath: "museum.flora.sets.berries.items[0]",
      kind: "unresolved-reference",
      message: 'Unknown item ID "missing_item"',
    },
    name: "an unknown museum item",
    path: ["museum", "flora", "sets", "berries", "items"],
    value: ["missing_item"],
  },
  {
    expected: {
      fieldPath: "quests.cooking.tart_quest.recipeId",
      kind: "malformed-payload",
      message: "Expected a value",
    },
    name: "a cooking quest without its recipe",
    path: ["quests", "cooking", "tart_quest"],
    value: { sources: [] },
  },
  {
    expected: {
      fieldPath: "quests.fetch.berry_quest.rewardRecipeId",
      kind: "unresolved-reference",
      message: 'Unknown recipe ID "missing_recipe"',
    },
    name: "an unknown fetch reward recipe",
    path: ["quests", "fetch", "berry_quest", "rewardRecipeId"],
    value: "missing_recipe",
  },
  {
    expected: {
      fieldPath: "quests.heart.date_quest.heartLevel",
      kind: "malformed-payload",
      message: "Expected a finite number",
    },
    name: "a heart quest without a numeric level",
    path: ["quests", "heart", "date_quest", "heartLevel"],
    value: "2",
  },
  {
    expected: {
      fieldPath: "quests.story.repair_the_bridge.heartLevelChanges[0].villagerId",
      kind: "unresolved-reference",
      message: 'Unknown villager ID "missing_villager"',
    },
    name: "an unknown heart-level-change villager",
    path: ["quests", "story", "repair_the_bridge", "heartLevelChanges"],
    value: [{ level: 1, villagerId: "missing_villager" }],
  },
  {
    expected: {
      fieldPath: "quests.side",
      kind: "malformed-payload",
      message: "Expected a known quest type",
    },
    name: "an unknown quest type",
    path: ["quests", "side"],
    value: {},
  },
  {
    expected: {
      fieldPath: "quests.story.made_up_quest",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "made_up_quest"',
    },
    name: "an emitted quest the game does not define",
    path: ["quests", "story", "made_up_quest"],
    value: { sources: [] },
  },
  {
    expected: {
      fieldPath: "stores.darcy.visibility.questId",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "repair_the_brigde"',
    },
    name: "a misspelled store unlock quest",
    path: ["stores", "darcy", "visibility"],
    value: { questId: "repair_the_brigde", type: "questCompleted" },
  },
  {
    expected: {
      fieldPath: "villagers.darcy.visibility.questId",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "breaking_the_last_seal"',
    },
    name: "a misspelled villager gate",
    path: ["villagers", "darcy", "visibility"],
    value: { questId: "breaking_the_last_seal", type: "questCompleted" },
  },
  {
    expected: {
      fieldPath: "mines.spells.summon_rain.sources[0].questId",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "the_watter_tablet"',
    },
    name: "an injected spell source with an unknown quest",
    path: ["mines", "spells", "summon_rain", "sources"],
    value: [
      { questId: "the_watter_tablet", questType: "story", trigger: "completion", type: "quest" },
    ],
  },
  {
    expected: {
      fieldPath: "animals.chicken.visibility.questId",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "repair_haydens_barn"',
    },
    name: "an animal gate quest the game does not define",
    path: ["animals", "chicken", "visibility"],
    value: { questId: "repair_haydens_barn", type: "questCompleted" },
  },
  {
    expected: {
      fieldPath: "items.honey.visibility.biomeId",
      kind: "unresolved-reference",
      message: 'Unknown biome ID "missing_biome"',
    },
    name: "an unknown biome in item visibility",
    path: ["items", "honey", "visibility"],
    value: { biomeId: "missing_biome", type: "biomeReached" },
  },
  {
    expected: {
      fieldPath: "items.honey.sources[0].visibility.questId",
      kind: "unresolved-reference",
      message: 'Unknown quest ID "missing_quest"',
    },
    name: "an unknown quest in a source visibility",
    path: ["items", "honey", "sources"],
    value: [
      {
        storeId: "darcy",
        type: "store",
        visibility: { questId: "missing_quest", type: "questAvailable" },
      },
    ],
  },
  {
    expected: {
      fieldPath: "categoryVisibility.dates.conditions[0].villagerId",
      kind: "unresolved-reference",
      message: 'Unknown villager ID "missing_villager"',
    },
    name: "an unknown villager in category visibility",
    path: ["categoryVisibility", "dates"],
    value: {
      conditions: [{ level: 8, type: "heartLevel", villagerId: "missing_villager" }],
      type: "or",
    },
  },
  {
    expected: {
      fieldPath: "categoryVisibility.dates.conditions",
      kind: "malformed-payload",
      message: "Expected a non-empty array of visibility conditions",
    },
    name: "an empty visibility conjunction",
    path: ["categoryVisibility", "dates"],
    value: { conditions: [], type: "or" },
  },
  {
    expected: {
      fieldPath: "villagers.balor.visibility.type",
      kind: "malformed-payload",
      message: "Expected a known visibility type",
    },
    name: "an unknown visibility type",
    path: ["villagers", "balor", "visibility"],
    value: { questId: "repair_the_bridge", type: "quest" },
  },
  {
    expected: {
      fieldPath: "villagers.balor.visibility.state",
      kind: "malformed-payload",
      message: "Unexpected field for questCompleted visibility",
    },
    name: "an unexpected visibility field",
    path: ["villagers", "balor", "visibility"],
    value: { questId: "repair_the_bridge", state: "completed", type: "questCompleted" },
  },
  {
    expected: {
      fieldPath: "pets.skins.sapling.sources[0].monsterId",
      kind: "unresolved-reference",
      message: 'Unknown monster ID "sapling"',
    },
    name: "an unknown pet skin monster",
    path: ["pets", "skins", "sapling", "sources"],
    value: [{ monsterId: "sapling", type: "monster" }],
  },
];

describe("validateAcquisitionSources on assembled tracker data", () => {
  const references = AcquisitionReferenceIndex.from({
    emitted: {
      items: ["wild_berries", "honey"],
      recipes: ["berry_tart"],
    },
    native: {
      animals: ["chicken"],
      mountAppearances: ["mistmare"],
      perks: ["mist_sight"],
      questTypes: ["cooking", "fetch", "heart", "story"],
      quests: ["repair_the_bridge", "the_water_tablet", "berry_quest", "tart_quest", "date_quest"],
      skills: ["foraging"],
      stores: ["darcy"],
      villagers: ["balor", "darcy"],
    },
  });

  it("accepts every collection in its real emitted shape", () => {
    expect(() => {
      validateAcquisitionSources(assembly(realShapes()), references);
    }).not.toThrow();
  });

  it.each(assembledReferenceCases)("reports $name", ({ expected, path, value }) => {
    expect(captureDiagnostics(withPatch(path, value), references)).toStrictEqual([
      { ...expected, targetId: expect.any(String) as unknown },
    ]);
  });
});

const gatedBy = (visibility: unknown) => ({
  categoryVisibility: { story: visibility },
  quests: {
    heart: {},
    story: {
      bridge: { sources: [] },
      first_rank_quest: { sources: [], townRankLevel: 0 },
      rank_quest: { sources: [], townRankLevel: 10 },
    },
  },
  recipes: { berry_tart: { sources: [{ type: "default" }] } },
  renown: {
    rewards: [],
    townRanks: [{ levels: { end: 9, start: 0 } }, { levels: { end: 19, start: 10 } }],
  },
});

describe("validateAcquisitionSources: visibility references", () => {
  const questTypes = ["cooking", "crown", "heart", "story"];
  const references = AcquisitionReferenceIndex.from({
    emitted: { recipes: ["berry_tart"] },
    native: {
      questTypes,
      quests: ["bridge", "rank_quest", "first_rank_quest"],
      villagers: ["balor"],
    },
  });

  it("accepts a reference that resolves to a gate", () => {
    expect(() => {
      validateAcquisitionSources(
        assembly(gatedBy({ questId: "rank_quest", type: "previousTownRank" })),
        references,
      );
    }).not.toThrow();
  });

  it("ignores a visibility field inside a game predicate's payload", () => {
    const data = gatedBy({ questId: "rank_quest", type: "previousTownRank" });
    const availability = {
      predicate: "native_flag",
      type: "gamePredicate",
      value: { visibility: { recipeId: "berry_tart", type: "recipeVisible" } },
    };
    const source = { availability, questId: "bridge", questType: "story", trigger: "completion" };
    const recipes = { berry_tart: { sources: [{ ...source, type: "quest" }] } };

    expect(() => {
      validateAcquisitionSources(assembly({ ...data, recipes }), references);
    }).not.toThrow();
  });

  it.each([
    { questId: "bridge", type: "previousTownRank" },
    { questId: "first_rank_quest", type: "previousTownRank" },
    { questId: "bridge", type: "heartQuestLevel", villagerId: "balor" },
    { recipeId: "berry_tart", type: "recipeVisible" },
    { questType: "crown", type: "questCategoryVisible" },
  ])("rejects a reference with no gate to resolve to: %j", (visibility) => {
    expect(captureDiagnostics(gatedBy(visibility), references)).toStrictEqual([
      {
        fieldPath: "categoryVisibility.story",
        kind: "malformed-payload",
        message: expect.stringContaining("has no gate to resolve to") as unknown,
        targetId: "categoryVisibility",
      },
    ]);
  });

  it("rejects a category gate that refers to itself inside a condition list", () => {
    const visibility = {
      conditions: [
        { level: 40, type: "renownLevel" },
        { questType: "story", type: "questCategoryVisible" },
      ],
      type: "and",
    };

    expect(captureDiagnostics(gatedBy(visibility), references)).toMatchObject([
      {
        fieldPath: "categoryVisibility.story",
        message: expect.stringContaining("Visibility reference cycle") as unknown,
      },
    ]);
  });
});

/** One of every collection the validator walks, in the shapes the extractors emit. */
const realShapes = (): Record<string, unknown> => ({
  almanac: {
    cooking: { items: [{ itemIds: ["wild_berries"], recipeId: "berry_tart" }] },
    forage: { items: [{ itemIds: ["honey"] }] },
  },
  animals: {
    chicken: {
      cosmetics: { egg_hat: { sources: [{ storeId: "darcy", type: "store" }] } },
      visibility: { questId: "repair_the_bridge", type: "questCompleted" },
    },
  },
  categoryVisibility: {
    dates: { conditions: [{ level: 8, type: "heartLevel", villagerId: "balor" }], type: "or" },
  },
  items: {
    honey: {
      sources: [
        {
          storeId: "darcy",
          type: "store",
          visibility: { questId: "repair_the_bridge", type: "questAvailable" },
        },
      ],
      visibility: { questId: "repair_the_bridge", type: "questCompleted" },
    },
    wild_berries: { sources: [{ type: "default" }] },
  },
  mines: {
    biomes: [],
    spells: {
      full_restore: { sources: [] },
      summon_rain: {
        sources: [
          {
            questId: "the_water_tablet",
            questType: "story",
            trigger: "completion",
            type: "quest",
          },
        ],
        visibility: { questId: "the_water_tablet", type: "questCompleted" },
      },
    },
  },
  mount: {
    appearances: {
      mistmare: {
        sources: [{ cost: 100, questId: "repair_the_bridge", type: "horse_statue" }],
      },
    },
    perks: {
      horsepower: {
        sources: [{ cost: 200, mountAppearanceId: "mistmare", type: "horse_statue" }],
      },
    },
  },
  museum: { flora: { sets: { berries: { items: ["wild_berries"] } } } },
  pets: {
    cosmetics: { halo: { sources: [{ storeId: "darcy", type: "store" }] } },
    skins: { sapling: { sources: [{ type: "default" }] } },
  },
  quests: {
    cooking: { tart_quest: { recipeId: "berry_tart", sources: [] } },
    fetch: {
      berry_quest: {
        itemId: "wild_berries",
        rewardRecipeId: "berry_tart",
        sources: [],
        villager: "balor",
      },
    },
    heart: {
      date_quest: {
        heartLevel: 2,
        sources: [],
        villager: "balor",
        visibility: {
          conditions: [
            { type: "villagerKnown", villagerId: "balor" },
            { perkId: "mist_sight", type: "perkUnlocked" },
            { level: 5, skillId: "foraging", type: "skillLevel" },
          ],
          type: "and",
        },
      },
    },
    story: {
      repair_the_bridge: {
        heartLevelChanges: [{ level: 1, villagerId: "darcy" }],
        sources: [],
      },
    },
  },
  recipes: { berry_tart: { sources: [{ type: "default" }] } },
  stores: { darcy: { visibility: { questId: "repair_the_bridge", type: "questCompleted" } } },
  villagers: {
    balor: {},
    darcy: { visibility: { questId: "repair_the_bridge", type: "questCompleted" } },
  },
});

const withPatch = (
  path: readonly string[],
  value: unknown,
  base: Record<string, unknown> = realShapes(),
): Record<string, unknown> => {
  let target = base;
  for (const key of path.slice(0, -1)) {
    target = target[key] as Record<string, unknown>;
  }
  const field = path.at(-1);
  if (field === undefined) {
    throw new Error("withPatch needs a non-empty path");
  }
  target[field] = value;
  return base;
};
