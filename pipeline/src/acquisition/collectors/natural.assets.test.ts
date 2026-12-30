import { assert, describe, expect, it } from "vitest";

import { isDoableToday, isSourceDoable } from "#lib/engine/availability.js";
import type { DayContext } from "#lib/engine/availability.js";
import type { Source } from "#lib/types/acquisition.js";
import type { ItemId, QuestId } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { buildCutsceneQuestMap } from "../../extract/cutscene-quest-map.js";
import { evaluateExpressions } from "../../parse/evaluate.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { parseFiddle } from "../../parse/parse-fiddle.js";
import { createRequirementContext } from "../../parse/requirements.js";
import { requireGameAssetsDir } from "../../test-helpers.js";
import { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { collectNaturalSources } from "./natural.js";
import { collectStoreSources } from "./stores.js";

type CropSource = Extract<Source, { type: "crop" }>;

const isUngatedFieldCrop = (source: CropSource) => !source.greenhouse && !source.availability;

const isSeasonalFieldCrop = (source: CropSource) =>
  !source.greenhouse && source.availability !== undefined;

const isFieldCrop = (source: Source) => source.type === "crop" && !source.greenhouse;

const isGreenhouseCrop = (source: Source) => source.type === "crop" && source.greenhouse === true;

const isBalorStock = (source: Source) => source.type === "store" && source.storeId === "balor";
const collectInstalledCropSources = () => {
  const { data: fiddle } = parseFiddle(requireGameAssetsDir());
  evaluateExpressions(fiddle);
  const items = new SourceAccumulator("items");
  collectNaturalSources(fiddle, items, { sharedDiagnostics: new PipelineDiagnostics() });
  return { fiddle, items };
};

const initialCropContext = () => {
  const ctx: Mutable<DayContext> = {
    progressionState: {
      hasUpperFloor: false,
      heartLevels: {},
      isDating: false,
      knownVillagers: new Set(),
      marriedVillager: undefined,
      mineFloor: 0,
      questVisibility: { ["upgrade_the_carpenters_shop" as QuestId]: "unavailable" },
      reachedSeason: "spring",
      renown: 0,
      showSpoilers: false,
      skillLevels: {},
      unlockedPerks: new Set(),
    },
    worldState: { season: "spring", weather: "calm" },
  };
  return ctx;
};

const addInstalledStoreSources = (fiddle: ParsedGameData, items: SourceAccumulator<"items">) => {
  // Balor's rotating crop & seed stock is already collected without a season restriction.
  collectStoreSources(
    fiddle,
    createRequirementContext(
      fiddle.requirements as Record<string, unknown>,
      buildCutsceneQuestMap(fiddle),
    ),
    {
      accumulator: items,
      animalCosmeticAccumulator: new AnimalCosmeticSourceAccumulator(),
      cosmeticAccumulator: new SourceAccumulator("cosmetics"),
      recipes: {
        diagnostics: new PipelineDiagnostics(),
        knownRecipeIds: new Set(),
        recipeIdByItemId: new Map(),
        sources: new SourceAccumulator("recipes"),
      },
    },
  );
};
const listCropSources = (items: SourceAccumulator<"items">) => {
  const crops = items
    .entries()
    .flatMap(([, sources]) => sources.filter((source) => source.type === "crop"));
  return crops;
};

const expectGreenhouseQuestGates = (crops: CropSource[]) => {
  const greenhouses = crops.filter((source) => source.greenhouse);
  for (const source of greenhouses) {
    expect(source.availability).toStrictEqual({
      questId: "upgrade_the_carpenters_shop",
      state: "completed",
      type: "quest",
    });
  }
};

const requireCarrotPaths = (items: SourceAccumulator<"items">) => {
  const carrot = items.get("carrot" as ItemId);

  const seasonal = carrot.find((entry) => isFieldCrop(entry));
  const greenhouse = carrot.find((entry) => isGreenhouseCrop(entry));
  assert(seasonal);
  assert(greenhouse);
  return { carrot, greenhouse, seasonal };
};

const prepareSummerWithGreenhouse = () => {
  const ctx = initialCropContext();
  ctx.worldState.season = "summer";
  ctx.progressionState.questVisibility["upgrade_the_carpenters_shop" as QuestId] = "completed";
  return ctx;
};

describe("crop acquisition with real assets", () => {
  it("gives every seeded crop a seasonal route and a quest-gated greenhouse route", () => {
    const { items } = collectInstalledCropSources();
    const crops = listCropSources(items);

    expect({
      greenhouse: crops.filter((source) => source.greenhouse).length,
      outdoor: crops.filter((source) => !source.greenhouse).length,
    }).toStrictEqual({ greenhouse: 55, outdoor: 55 });
    expect(
      crops
        .filter((entry) => isUngatedFieldCrop(entry))
        .map((source) => source.seedItemId)
        .toSorted(),
    ).toStrictEqual(["seed_mystery_bag", "seed_temple_flower"]);

    const outdoor = crops.filter((entry) => isSeasonalFieldCrop(entry));

    expect(outdoor).toHaveLength(53);

    for (const source of outdoor) {
      expect(source.availability).toStrictEqual({
        seasons: [expect.stringMatching(/^(?:spring|summer|fall|winter)$/u)],
        type: "season",
      });
    }
    expectGreenhouseQuestGates(crops);
  });

  it("keeps the native season encodings & greenhouse blueprint reward", () => {
    const { fiddle } = collectInstalledCropSources();

    // The only numeric seasons value is the default's required-field placeholder.
    const prototypes = (fiddle.object_prototypes as { crop: Record<string, { seasons: unknown }> })
      .crop;

    expect(
      Object.entries(prototypes).filter(([, crop]) => typeof crop.seasons === "number"),
    ).toStrictEqual([["default", expect.objectContaining({ seasons: -1 })]]);
    expect(Object.values(prototypes).some((crop) => Array.isArray(crop.seasons))).toBe(true);

    const quests = fiddle.quests as { story_quests: Record<string, { rewards: unknown[] }> };

    expect(quests.story_quests.upgrade_the_carpenters_shop.rewards).toContainEqual({
      item: "small_greenhouse_white_blueprint",
    });
  });

  it("makes carrots available outdoors in season & in the greenhouse after its quest", () => {
    const { items } = collectInstalledCropSources();
    const { carrot, seasonal, greenhouse } = requireCarrotPaths(items);
    const ctx = initialCropContext();

    expect({
      greenhouse: isSourceDoable(greenhouse, ctx),
      outdoor: isSourceDoable(seasonal, ctx),
    }).toStrictEqual({ greenhouse: false, outdoor: true });
    expect(isDoableToday({ sources: carrot }, ctx)).toBe(true);

    ctx.worldState.season = "summer";

    expect(isDoableToday({ sources: carrot }, ctx)).toBe(false);

    ctx.progressionState.questVisibility["upgrade_the_carpenters_shop" as QuestId] = "completed";

    expect(isSourceDoable(greenhouse, ctx)).toBe(true);
    expect(isDoableToday({ sources: carrot }, ctx)).toBe(true);
  });

  it("collects both acquisition paths for carrots", () => {
    const { items } = collectInstalledCropSources();

    expect(items.get("carrot" as ItemId)).toHaveLength(2);
  });

  it("collects Balor’s rotating carrots & carrot seeds with their quest gates", () => {
    const { fiddle, items } = collectInstalledCropSources();
    addInstalledStoreSources(fiddle, items);
    const ctx = prepareSummerWithGreenhouse();

    for (const [itemId, questId] of [
      ["carrot", "repair_the_general_store"],
      ["seed_carrot", "upgrade_the_carpenters_shop"],
    ]) {
      const balor = items.get(itemId as ItemId).filter((entry) => isBalorStock(entry));

      expect(balor).toHaveLength(1);
      expect(balor[0]).toMatchObject({
        availability: {
          questId,
          state: "completed",
          type: "quest",
        },
      });
    }
    ctx.progressionState.questVisibility["repair_the_general_store" as QuestId] = "completed";

    expect(isDoableToday({ sources: items.get("carrot" as ItemId) }, ctx)).toBe(true);
  });
});
