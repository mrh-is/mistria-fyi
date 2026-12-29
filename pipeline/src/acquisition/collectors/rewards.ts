import type { ActivityId, AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type {
  AnimalId,
  CosmeticId,
  DateId,
  FestivalId,
  ItemId,
  MuseumWingId,
  PetCosmeticSetId,
  QuestId,
  QuestType,
  Season,
  StoreId,
  VillagerId,
} from "#lib/types/tracker-data.js";

import { expectNumber, expectRecord, expectString } from "../../data-shapes.js";
import type { SourceFieldLocation } from "../../data-shapes.js";
import {
  buildQuestTypeIndex,
  firstRequiredItemId,
  scrollTargetOf,
} from "../../extractor-helpers.js";
import { FESTIVAL_SEASON_MAP } from "../../overrides/game-facts.js";
import { sourceFileFor } from "../../parse/parse-fiddle.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { parseRequirements } from "../../parse/requirements.js";
import type { RequirementContext } from "../../parse/requirements.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { projectRequirementExpressionToAvailability } from "../requirement-projector.js";
import type { SourceAccumulator } from "../source-accumulator.js";

type LetterRewardSource = Extract<
  Source,
  { type: "donate_item" | "letter" | "reach_day" | "ship_item" | "spouseGift" | "wedding" }
>;

const isSeason = (value: string): value is Season => SEASONS.some((season) => season === value);

const TEN_HEART_SUFFIX = "_ten_hearts";

export const collectRewardSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  petCosmeticAccumulator: SourceAccumulator<"petCosmetics">,
  recipes: RecipeAcquisitionContext,
  requirementContext: RequirementContext,
): void => {
  collectQuestRewardSources(
    fiddle,
    accumulator,
    cosmeticAccumulator,
    animalCosmeticAccumulator,
    recipes,
  );
  collectFestivalStockSources(
    fiddle,
    accumulator,
    cosmeticAccumulator,
    animalCosmeticAccumulator,
    recipes,
  );
  collectAnimalFestivalRewardSources(fiddle, accumulator, animalCosmeticAccumulator);
  collectRenownRewardSources(fiddle, accumulator, cosmeticAccumulator, recipes);
  collectLetterRewardSources(fiddle, accumulator, recipes, requirementContext);
  collectMuseumDonationRewardSources(fiddle, accumulator, cosmeticAccumulator, recipes);
  collectProposalSources(fiddle, accumulator);
  collectDateSources(fiddle, accumulator);
  collectEngagementSources(fiddle, accumulator);
  collectWeddingCosmeticSources(fiddle, cosmeticAccumulator);
  collectChickenStatueLootSources(
    fiddle,
    accumulator,
    animalCosmeticAccumulator,
    petCosmeticAccumulator,
    recipes,
  );
};

const SMALL_ANIMAL_KINDS = ["capybara", "chicken", "duck", "rabbit"];
const LARGE_ANIMAL_KINDS = ["alpaca", "cow", "horse", "sheep"];

const SUPPORTED_CONDITIONAL_LETTER_KEYS = new Set([
  "baby_is_due",
  "completed_quest",
  "invert",
  "or",
  "reached_renown_level",
  "seen_cutscene",
  "unlocked_deep_woods",
  "world_fact_is",
]);

const projectLetterAvailability = (
  requirements: Record<string, unknown>,
  context: SourceFieldLocation,
  requirementContext: RequirementContext,
): AvailabilityCondition | undefined => {
  if (Object.keys(requirements).length === 0) {
    return undefined;
  }
  const expression = parseRequirements(
    requirements,
    requirementContext.namedRequirements,
    requirementContext.primitivePredicates,
    context,
  );
  const availability = projectRequirementExpressionToAvailability(
    expression,
    requirementContext,
    context,
  );
  return availability.type === "always" ? undefined : availability;
};

const classifyLetterTrigger = (
  reqs: Record<string, unknown> | undefined,
  context: SourceFieldLocation,
  recipes: RecipeAcquisitionContext,
  requirementContext: RequirementContext,
): LetterRewardSource | undefined => {
  const letterId = context.entityId ?? context.fieldPath;
  const sourceWithRemainder = (source: LetterRewardSource, key: string): LetterRewardSource => {
    const remainder = Object.fromEntries(
      Object.entries(reqs ?? {}).filter(([name]) => name !== key),
    );
    const availability = projectLetterAvailability(remainder, context, requirementContext);
    return availability ? { ...source, availability } : source;
  };

  if (reqs?.is_player_birthday === true) {
    const availability = projectLetterAvailability(reqs, context, requirementContext);
    return {
      letterId,
      trigger: "birthday",
      type: "letter",
      ...(availability ? { availability } : {}),
    };
  }
  if (typeof reqs?.is_spouse === "string") {
    return sourceWithRemainder(
      { type: "spouseGift", villagerId: reqs.is_spouse as VillagerId },
      "is_spouse",
    );
  }
  if (typeof reqs?.shipped_item === "string") {
    return sourceWithRemainder(
      { triggerItemId: reqs.shipped_item as ItemId, type: "ship_item" },
      "shipped_item",
    );
  }
  if (typeof reqs?.donated_item === "string") {
    return sourceWithRemainder(
      { triggerItemId: reqs.donated_item as ItemId, type: "donate_item" },
      "donated_item",
    );
  }
  if (reqs?.reached_date !== undefined) {
    try {
      const reachedDate = expectRecord(reqs.reached_date, context);
      const season =
        reachedDate.season === undefined
          ? "spring"
          : expectString(reachedDate.season, {
              ...context,
              fieldPath: `${context.fieldPath}.season`,
            });
      if (!isSeason(season)) {
        throw new Error(
          `Invalid season for ${context.entityId}.${context.fieldPath}.season in ${context.sourcePath}`,
        );
      }
      const source: LetterRewardSource = {
        triggerDate: {
          day:
            reachedDate.day === undefined
              ? 1
              : expectNumber(reachedDate.day, {
                  ...context,
                  fieldPath: `${context.fieldPath}.day`,
                }),
          season,
          ...(reachedDate.year === undefined
            ? {}
            : {
                year: expectNumber(reachedDate.year, {
                  ...context,
                  fieldPath: `${context.fieldPath}.year`,
                }),
              }),
        },
        type: "reach_day",
      };
      return sourceWithRemainder(source, "reached_date");
    } catch (error) {
      throw new Error(`unparseable-reached-date: ${(error as Error).message}`, { cause: error });
    }
  }
  if (
    reqs &&
    Object.keys(reqs).length > 0 &&
    Object.keys(reqs).some((key) => SUPPORTED_CONDITIONAL_LETTER_KEYS.has(key))
  ) {
    const availability = projectLetterAvailability(reqs, context, requirementContext);
    return {
      letterId,
      trigger: "condition",
      type: "letter",
      ...(availability ? { availability } : {}),
    };
  }

  recipes.diagnostics.add({
    fieldPath: `letters.${letterId}.requirements`,
    kind: "letter-without-trigger",
    message: `letter "${letterId}" has rewards but no recognized requirement trigger`,
    targetId: letterId,
  });
  return undefined;
};

const collectAnimalFestivalRewardSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  animalCosmeticAccumulator?: AnimalCosmeticSourceAccumulator,
): void => {
  const misc = fiddle.misc as Record<string, unknown> | undefined;
  if (!misc) {
    return;
  }

  const festivalSource: Source = {
    activityId: "animal_contest" as ActivityId,
    festivalId: "animal" as FestivalId,
    type: "festival_activity",
  };

  const expandRewards = (rewards: unknown, animalKinds: string[]): void => {
    if (!Array.isArray(rewards)) {
      return;
    }

    for (const entry of rewards) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const obj = entry as Record<string, unknown>;
      const template = obj.placeable as string | undefined;
      if (!template) {
        continue;
      }

      for (const kind of animalKinds) {
        const itemId = template.replace("{AnimalKind}", kind) as ItemId;
        accumulator.add(itemId, festivalSource);
      }

      const cosmeticId = obj.cosmetic as CosmeticId | undefined;
      if (cosmeticId && animalCosmeticAccumulator) {
        for (const kind of animalKinds) {
          animalCosmeticAccumulator.add(kind as AnimalId, cosmeticId, festivalSource);
        }
      }
    }
  };

  expandRewards(misc.small_animal_festival_rewards, SMALL_ANIMAL_KINDS);
  expandRewards(misc.large_animal_festival_rewards, LARGE_ANIMAL_KINDS);
};

const collectChickenStatueLootSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  petCosmeticAccumulator: SourceAccumulator<"petCosmetics">,
  recipes: RecipeAcquisitionContext,
): void => {
  const chickenStatue = fiddle.chicken_statue as
    | Record<string, Record<string, unknown>>
    | undefined;
  if (!chickenStatue) {
    return;
  }

  const misc = fiddle.misc as Record<string, unknown> | undefined;
  const chickenMisc = (misc?.chicken_statue as Record<string, unknown>) ?? {};
  const lowCost = (chickenMisc.low_price as number | undefined) ?? 10;
  const highCost = (chickenMisc.high_price as number | undefined) ?? lowCost;
  if (chickenStatue.common) {
    for (const [key, value] of [
      ["low_price", chickenMisc.low_price],
      ["high_price", chickenMisc.high_price],
    ] as const) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new TypeError(`Invalid or missing numeric value "misc.chicken_statue.${key}"`);
      }
    }
  }

  for (const [, tier] of Object.entries(chickenStatue)) {
    if (typeof tier !== "object" || tier === null) {
      continue;
    }
    for (const rollKey of ["small_roll", "large_roll"]) {
      const cost = rollKey === "small_roll" ? lowCost : highCost;
      const rolls = tier[rollKey];
      if (!Array.isArray(rolls)) {
        continue;
      }

      for (const entry of rolls) {
        if (typeof entry !== "object" || entry === null) {
          continue;
        }
        const obj = entry as Record<string, unknown>;
        const scrollTarget = scrollTargetOf(obj);
        if (scrollTarget) {
          addRecipeScrollSource(
            scrollTarget,
            { cost, type: "chicken_statue" },
            recipes,
            "chicken_statue",
          );
        }

        const itemId = obj.item as ItemId | undefined;
        if (itemId) {
          accumulator.add(itemId, { cost, type: "chicken_statue" });
        }

        const animalCosmeticId = obj.animal_cosmetic as CosmeticId | undefined;
        const animalId = obj.animal as AnimalId | undefined;
        if (animalCosmeticId && animalId && animalCosmeticAccumulator) {
          animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
            cost,
            type: "chicken_statue",
          });
        }

        const petCosmeticId = obj.pet_cosmetic as PetCosmeticSetId | undefined;
        if (petCosmeticId && petCosmeticAccumulator) {
          petCosmeticAccumulator.add(petCosmeticId, {
            cost,
            type: "chicken_statue",
          });
        }
      }
    }
  }
};

const collectDateSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const dates = fiddle.dates as Record<string, Record<string, unknown>> | undefined;
  if (!dates) {
    return;
  }

  for (const [dateId, dateData] of Object.entries(dates)) {
    if (dateId === "default" || typeof dateData !== "object" || dateData === null) {
      continue;
    }

    const photoItem = dateData.photo_item as ItemId | undefined;
    if (photoItem && photoItem !== "<n/a>") {
      accumulator.add(photoItem, {
        dateId: dateId as DateId,
        type: "date",
      });
    }
  }
};

const collectEngagementSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const cutscenes = fiddle.cutscenes as Record<string, Record<string, unknown>> | undefined;
  if (!cutscenes) {
    return;
  }

  const engagement = cutscenes.engagement_tutorial as Record<string, unknown> | undefined;
  if (engagement) {
    const givenItems = Array.isArray(engagement.given_items) ? engagement.given_items : [];
    for (const entry of givenItems) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const itemId = (entry as Record<string, unknown>).item_id as ItemId | undefined;
      if (itemId) {
        accumulator.add(itemId, { type: "engagement" });
      }
    }
  }

  const wedding = cutscenes.wedding as Record<string, unknown> | undefined;
  if (wedding) {
    const givenItems = Array.isArray(wedding.given_items) ? wedding.given_items : [];
    for (const entry of givenItems) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const itemId = (entry as Record<string, unknown>).item_id as ItemId | undefined;
      if (itemId) {
        accumulator.add(itemId, { type: "wedding" });
      }
    }
  }
};

const collectFestivalStockSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void => {
  const festivals = fiddle.festivals as Record<string, Record<string, unknown>> | undefined;
  if (!festivals) {
    return;
  }

  for (const [festivalId, fest] of Object.entries(festivals)) {
    if (festivalId === "default" || typeof fest !== "object" || fest === null) {
      continue;
    }

    const stocks = fest.stocks as Record<string, unknown> | undefined;
    if (!stocks) {
      continue;
    }

    const season = FESTIVAL_SEASON_MAP[festivalId];

    for (const [storeId, stockData] of Object.entries(stocks)) {
      if (storeId === "default" || !Array.isArray(stockData)) {
        continue;
      }

      for (const entry of stockData) {
        if (typeof entry !== "object" || entry === null) {
          continue;
        }
        const obj = entry as Record<string, unknown>;

        const source: Source = {
          ...(season ? { availability: { seasons: [season], type: "season" as const } } : {}),
          festivalId: festivalId as FestivalId,
          storeId: storeId as StoreId,
          type: "festival",
        };
        const scrollTarget = scrollTargetOf(obj);
        if (scrollTarget) {
          addRecipeScrollSource(
            scrollTarget,
            source,
            recipes,
            `festivals/${festivalId}/${storeId}`,
          );
          continue;
        }

        const animalCosmeticId = obj.animal_cosmetic as CosmeticId | undefined;
        const animalId = obj.animal as AnimalId | undefined;
        if (animalCosmeticId && animalId && animalCosmeticAccumulator) {
          animalCosmeticAccumulator.add(animalId, animalCosmeticId, source);
          continue;
        }

        const cosmeticId = obj.cosmetic as CosmeticId | undefined;
        const itemId = obj.item as ItemId | undefined;
        const targetId = cosmeticId ?? itemId;
        if (!targetId) {
          continue;
        }

        if (cosmeticId && cosmeticAccumulator) {
          cosmeticAccumulator.add(cosmeticId, source);
        } else {
          accumulator.add(targetId as ItemId, source);
        }
      }
    }
  }
};

const collectLetterRewardSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  recipes: RecipeAcquisitionContext,
  requirementContext: RequirementContext,
): void => {
  const letters = fiddle.letters as Record<string, Record<string, unknown>> | undefined;
  if (!letters) {
    return;
  }

  for (const [letterId, letter] of Object.entries(letters)) {
    if (typeof letter !== "object" || letter === null) {
      continue;
    }

    const items = Array.isArray(letter.items) ? letter.items : [];
    if (items.length === 0) {
      continue;
    }

    const reqs = letter.requirements as Record<string, unknown> | undefined;
    const source = classifyLetterTrigger(
      reqs,
      {
        entityId: letterId,
        fieldPath: "requirements.reached_date",
        sourcePath: sourceFileFor(fiddle, `letters.${letterId}`),
      },
      recipes,
      requirementContext,
    );
    if (!source) {
      continue;
    }

    for (const entry of items) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const obj = entry as Record<string, unknown>;

      const scrollTarget = scrollTargetOf(obj);
      if (scrollTarget) {
        addRecipeScrollSource(scrollTarget, source, recipes, `letters/${letterId}`);
        continue;
      }

      const itemId = obj.item_name as ItemId | undefined;
      if (itemId) {
        accumulator.add(itemId, source);
      }
    }
  }
};

const collectMuseumDonationRewardSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  recipes: RecipeAcquisitionContext,
): void => {
  const wings = fiddle.museum_wings as Record<string, Record<string, unknown>> | undefined;
  if (!wings) {
    return;
  }

  for (const [wingId, wing] of Object.entries(wings)) {
    if (typeof wing !== "object" || wing === null) {
      continue;
    }

    const rewards: unknown[] = Array.isArray(wing.rewards) ? wing.rewards : [];

    for (let i = 0; i < rewards.length; i++) {
      const reward = rewards[i];
      if (typeof reward !== "object" || reward === null) {
        continue;
      }
      const rewardObj = reward as Record<string, unknown>;

      const entries = Array.isArray(rewardObj.entries) ? rewardObj.entries : [];
      const setCount = i + 1;

      for (const entry of entries) {
        if (typeof entry !== "object" || entry === null) {
          continue;
        }
        const obj = entry as Record<string, unknown>;

        const scrollTarget = scrollTargetOf(obj);
        if (scrollTarget) {
          addRecipeScrollSource(
            scrollTarget,
            {
              setCount,
              type: "museum_donation",
              wingId: wingId as MuseumWingId,
            },
            recipes,
            `museum_wings/${wingId}`,
          );
          continue;
        }

        const cosmeticId = obj.cosmetic as CosmeticId | undefined;
        const itemId = obj.item as ItemId | undefined;
        const targetId = cosmeticId ?? itemId;
        if (!targetId) {
          continue;
        }

        const source: Source = {
          setCount,
          type: "museum_donation",
          wingId: wingId as MuseumWingId,
        };

        if (cosmeticId && cosmeticAccumulator) {
          cosmeticAccumulator.add(cosmeticId, source);
        } else {
          accumulator.add(targetId as ItemId, source);
        }
      }
    }
  }
};

const collectProposalSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const cutscenes = fiddle.cutscenes as Record<string, Record<string, unknown>> | undefined;
  if (!cutscenes) {
    return;
  }

  for (const [sceneId, scene] of Object.entries(cutscenes)) {
    if (!sceneId.endsWith(TEN_HEART_SUFFIX)) {
      continue;
    }
    if (typeof scene !== "object" || scene === null) {
      continue;
    }

    const villagerId = sceneId.slice(0, -TEN_HEART_SUFFIX.length) as VillagerId;
    const givenItems = Array.isArray(scene.given_items) ? scene.given_items : [];

    for (const entry of givenItems) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const itemId = (entry as Record<string, unknown>).item_id as ItemId | undefined;
      if (itemId) {
        accumulator.add(itemId, {
          type: "proposal",
          villagerId,
        });
      }
    }
  }
};

const collectQuestRewardSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void => {
  const quests = fiddle.quests as Record<string, Record<string, unknown>> | undefined;
  if (!quests) {
    return;
  }

  const questTypeIndex = buildQuestTypeIndex(fiddle);
  for (const [nativeQuestGroup, questGroup] of Object.entries(quests)) {
    if (typeof questGroup !== "object" || questGroup === null) {
      continue;
    }

    for (const [questId, quest] of Object.entries(questGroup)) {
      if (questId === "default" || typeof quest !== "object" || quest === null) {
        continue;
      }

      const questData = quest as Record<string, unknown>;
      const rewards: unknown[] = Array.isArray(questData.rewards) ? questData.rewards : [];
      processQuestRewards(
        rewards,
        questId,
        accumulator,
        cosmeticAccumulator,
        animalCosmeticAccumulator,
        recipes,
        nativeQuestGroup,
        questData,
        questTypeIndex.get(questId as QuestId),
      );

      const stages = Array.isArray(questData.stages) ? questData.stages : [];
      for (const stage of stages) {
        if (typeof stage !== "object" || stage === null) {
          continue;
        }
        const stageData = stage as Record<string, unknown>;
        const stageRewards = Array.isArray(stageData.rewards) ? stageData.rewards : [];
        processQuestRewards(
          stageRewards,
          questId,
          accumulator,
          cosmeticAccumulator,
          animalCosmeticAccumulator,
          recipes,
          nativeQuestGroup,
          questData,
          questTypeIndex.get(questId as QuestId),
        );
      }
    }
  }
};

const collectRenownRewardSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  recipes: RecipeAcquisitionContext,
): void => {
  const renown = fiddle.renown as Record<string, unknown> | undefined;
  if (!renown) {
    return;
  }

  const rewards: unknown[] = Array.isArray(renown.rewards) ? renown.rewards : [];

  for (let i = 0; i < rewards.length; i++) {
    const reward = rewards[i];
    if (typeof reward !== "object" || reward === null) {
      continue;
    }
    const obj = reward as Record<string, unknown>;
    if (typeof obj.item === "string") {
      const recipeId = recipes.recipeIdByItemId.get(obj.item);
      if (recipeId) {
        recipes.sources.add(recipeId, { level: i + 1, type: "renown" });
      }
    }
    const cosmeticId = obj.cosmetic as CosmeticId | undefined;
    const itemId = obj.item as ItemId | undefined;
    const targetId = cosmeticId ?? itemId;
    if (!targetId) {
      continue;
    }

    const source: Source = {
      level: i + 1,
      type: "renown",
    };

    if (cosmeticId && cosmeticAccumulator) {
      cosmeticAccumulator.add(cosmeticId, source);
    } else {
      accumulator.add(targetId as ItemId, source);
    }
  }
};

const collectWeddingCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
): void => {
  if (!cosmeticAccumulator) {
    return;
  }

  const misc = fiddle.misc as Record<string, unknown> | undefined;
  const weddingAssets = misc?.wedding_assets;
  if (!Array.isArray(weddingAssets)) {
    return;
  }

  for (const cosmeticId of weddingAssets) {
    if (typeof cosmeticId === "string") {
      cosmeticAccumulator.add(cosmeticId as CosmeticId, { type: "wedding" });
    }
  }
};

const processQuestRewards = (
  rewards: unknown[],
  questId: string,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
  nativeQuestGroup: string,
  quest: Record<string, unknown>,
  questType: QuestType | undefined,
): void => {
  for (const reward of rewards) {
    if (typeof reward !== "object" || reward === null) {
      continue;
    }
    const obj = reward as Record<string, unknown>;
    const scrollTarget = scrollTargetOf(obj);
    if (
      scrollTarget &&
      ["fetch_quests", "stillwell_challenges", "story_quests", "tali_challenges"].includes(
        nativeQuestGroup,
      )
    ) {
      if (!questType) {
        throw new Error(`Unable to normalize quest type for "${questId}"`);
      }
      const itemId = firstRequiredItemId(questId, quest);
      const challengeRecipeId = itemId ? recipes.recipeIdByItemId.get(itemId) : undefined;
      addRecipeScrollSource(
        scrollTarget,
        {
          questId: questId as QuestId,
          questType,
          trigger: "completion",
          type: "quest",
          ...(nativeQuestGroup === "fetch_quests" && itemId
            ? { requestedItemId: itemId as ItemId }
            : {}),
          ...(nativeQuestGroup === "tali_challenges" && challengeRecipeId
            ? { challengeRecipeId }
            : {}),
        },
        recipes,
        `${nativeQuestGroup}/${questId}`,
      );
    }

    if (obj.item) {
      accumulator.add(obj.item as ItemId, {
        questId: questId as QuestId,
        trigger: "completion",
        type: "quest",
      });
    }

    if (obj.player_cosmetic && cosmeticAccumulator) {
      cosmeticAccumulator.add(obj.player_cosmetic as CosmeticId, {
        questId: questId as QuestId,
        trigger: "completion",
        type: "quest",
      });
    }

    const animalCosmeticId = obj.animal_cosmetic as CosmeticId | undefined;
    const animalId = obj.animal as AnimalId | undefined;
    if (animalCosmeticId && animalId && animalCosmeticAccumulator) {
      animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
        questId: questId as QuestId,
        trigger: "completion",
        type: "quest",
      });
    }

    if (obj.tiers && Array.isArray(obj.tiers)) {
      for (const tier of obj.tiers) {
        if (typeof tier !== "object" || tier === null) {
          continue;
        }
        const tierRewards = Array.isArray((tier as Record<string, unknown>).rewards)
          ? ((tier as Record<string, unknown>).rewards as unknown[])
          : [];
        processQuestRewards(
          tierRewards,
          questId,
          accumulator,
          cosmeticAccumulator,
          animalCosmeticAccumulator,
          recipes,
          nativeQuestGroup,
          quest,
          questType,
        );
      }
    }
  }
};
