import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { QuestType, Season } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { isRecord, lookup } from "#lib/utils/record.js";

import {
  childTables,
  expectNumber,
  expectRecord,
  expectRecordArray,
  expectString,
  optionalField,
  optionalNumber,
  optionalString,
  tableAt,
} from "../../data-shapes.js";
import type { SourceFieldLocation } from "../../data-shapes.js";
import { errorMessage } from "../../error-message.js";
import {
  buildQuestTypeIndex,
  firstRequiredItemId,
  scrollTargetOf,
} from "../../extractor-helpers.js";
import {
  toActivityId,
  toAnimalId,
  toCosmeticId,
  toDateId,
  toFestivalId,
  toItemId,
  toMuseumWingId,
  toPetCosmeticSetId,
  toQuestId,
  toStoreId,
  toVillagerId,
} from "../../ids.js";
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
      { type: "spouseGift", villagerId: toVillagerId(reqs.is_spouse) },
      "is_spouse",
    );
  }
  if (typeof reqs?.shipped_item === "string") {
    return sourceWithRemainder(
      { triggerItemId: toItemId(reqs.shipped_item), type: "ship_item" },
      "shipped_item",
    );
  }
  if (typeof reqs?.donated_item === "string") {
    return sourceWithRemainder(
      { triggerItemId: toItemId(reqs.donated_item), type: "donate_item" },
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
      throw new Error(`unparseable-reached-date: ${errorMessage(error)}`, { cause: error });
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
  const misc = tableAt(fiddle, "misc");
  if (!misc) {
    return;
  }

  const festivalSource: Source = {
    activityId: toActivityId("animal_contest"),
    festivalId: toFestivalId("animal"),
    type: "festival_activity",
  };

  const expandRewards = (rewards: unknown, animalKinds: string[]): void => {
    if (!Array.isArray(rewards)) {
      return;
    }

    for (const entry of rewards) {
      if (!isRecord(entry)) {
        continue;
      }
      const template = optionalString(entry, "placeable");
      if (!hasText(template)) {
        continue;
      }

      for (const kind of animalKinds) {
        const itemId = toItemId(template.replace("{AnimalKind}", kind));
        accumulator.add(itemId, festivalSource);
      }

      const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
      if (cosmeticId !== undefined && animalCosmeticAccumulator) {
        for (const kind of animalKinds) {
          animalCosmeticAccumulator.add(toAnimalId(kind), cosmeticId, festivalSource);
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
  const chickenStatue = tableAt(fiddle, "chicken_statue");
  if (!chickenStatue) {
    return;
  }

  const misc = tableAt(fiddle, "misc");
  const chickenMisc = tableAt(misc, "chicken_statue") ?? {};
  if (tableAt(chickenStatue, "common")) {
    for (const [key, value] of [
      ["low_price", chickenMisc.low_price],
      ["high_price", chickenMisc.high_price],
    ] as const) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new TypeError(`Invalid or missing numeric value "misc.chicken_statue.${key}"`);
      }
    }
  }
  const lowCost = optionalNumber(chickenMisc, "low_price") ?? 10;
  const highCost = optionalNumber(chickenMisc, "high_price") ?? lowCost;

  for (const [, tier] of childTables(chickenStatue)) {
    for (const rollKey of ["small_roll", "large_roll"]) {
      const cost = rollKey === "small_roll" ? lowCost : highCost;
      const rolls = tier[rollKey];
      if (!Array.isArray(rolls)) {
        continue;
      }

      for (const entry of rolls) {
        if (!isRecord(entry)) {
          continue;
        }
        const scrollTarget = scrollTargetOf(entry);
        if (scrollTarget !== undefined) {
          addRecipeScrollSource(
            scrollTarget,
            { cost, type: "chicken_statue" },
            recipes,
            "chicken_statue",
          );
        }

        const itemId = optionalField(entry, "item", toItemId);
        if (itemId !== undefined) {
          accumulator.add(itemId, { cost, type: "chicken_statue" });
        }

        const animalCosmeticId = optionalField(entry, "animal_cosmetic", toCosmeticId);
        const animalId = optionalField(entry, "animal", toAnimalId);
        if (animalCosmeticId !== undefined && animalId !== undefined) {
          animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
            cost,
            type: "chicken_statue",
          });
        }

        const petCosmeticId = optionalField(entry, "pet_cosmetic", toPetCosmeticSetId);
        if (petCosmeticId !== undefined) {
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
  const dates = tableAt(fiddle, "dates");
  if (!dates) {
    return;
  }

  for (const [dateId, dateData] of childTables(dates)) {
    if (dateId === "default") {
      continue;
    }

    const photoItem = optionalField(dateData, "photo_item", toItemId);
    if (photoItem !== undefined && photoItem !== "<n/a>") {
      accumulator.add(photoItem, {
        dateId: toDateId(dateId),
        type: "date",
      });
    }
  }
};

const collectEngagementSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const cutscenes = tableAt(fiddle, "cutscenes");
  if (!cutscenes) {
    return;
  }

  const engagement = tableAt(cutscenes, "engagement_tutorial");
  if (engagement) {
    const givenItems = Array.isArray(engagement.given_items) ? engagement.given_items : [];
    for (const entry of givenItems) {
      if (!isRecord(entry)) {
        continue;
      }
      const itemId = optionalField(entry, "item_id", toItemId);
      if (itemId !== undefined) {
        accumulator.add(itemId, { type: "engagement" });
      }
    }
  }

  const wedding = tableAt(cutscenes, "wedding");
  if (wedding) {
    const givenItems = Array.isArray(wedding.given_items) ? wedding.given_items : [];
    for (const entry of givenItems) {
      if (!isRecord(entry)) {
        continue;
      }
      const itemId = optionalField(entry, "item_id", toItemId);
      if (itemId !== undefined) {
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
  const festivals = tableAt(fiddle, "festivals");
  if (!festivals) {
    return;
  }

  for (const [festivalId, fest] of childTables(festivals)) {
    if (festivalId === "default") {
      continue;
    }

    const stocks = tableAt(fest, "stocks");
    if (!stocks) {
      continue;
    }

    const season = lookup(FESTIVAL_SEASON_MAP, festivalId);

    for (const [storeId, stockData] of Object.entries(stocks)) {
      if (storeId === "default" || !Array.isArray(stockData)) {
        continue;
      }

      for (const entry of stockData) {
        if (!isRecord(entry)) {
          continue;
        }

        const source: Source = {
          ...(season ? { availability: { seasons: [season], type: "season" as const } } : {}),
          festivalId: toFestivalId(festivalId),
          storeId: toStoreId(storeId),
          type: "festival",
        };
        const scrollTarget = scrollTargetOf(entry);
        if (scrollTarget !== undefined) {
          addRecipeScrollSource(
            scrollTarget,
            source,
            recipes,
            `festivals/${festivalId}/${storeId}`,
          );
          continue;
        }

        const animalCosmeticId = optionalField(entry, "animal_cosmetic", toCosmeticId);
        const animalId = optionalField(entry, "animal", toAnimalId);
        if (animalCosmeticId !== undefined && animalId !== undefined) {
          animalCosmeticAccumulator.add(animalId, animalCosmeticId, source);
          continue;
        }

        const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
        const itemId = optionalField(entry, "item", toItemId);
        const targetId = cosmeticId ?? itemId;
        if (targetId === undefined) {
          continue;
        }

        if (cosmeticId === undefined) {
          accumulator.add(toItemId(targetId), source);
        } else {
          cosmeticAccumulator.add(cosmeticId, source);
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
  const letters = tableAt(fiddle, "letters");
  if (!letters) {
    return;
  }

  for (const [letterId, letter] of childTables(letters)) {
    const items = Array.isArray(letter.items) ? letter.items : [];
    if (items.length === 0) {
      continue;
    }

    const reqs = tableAt(letter, "requirements");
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
      if (!isRecord(entry)) {
        continue;
      }

      const scrollTarget = scrollTargetOf(entry);
      if (scrollTarget !== undefined) {
        addRecipeScrollSource(scrollTarget, source, recipes, `letters/${letterId}`);
        continue;
      }

      const itemId = optionalField(entry, "item_name", toItemId);
      if (itemId !== undefined) {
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
  const wings = tableAt(fiddle, "museum_wings");
  if (!wings) {
    return;
  }

  for (const [wingId, wing] of childTables(wings)) {
    const rewards: unknown[] = Array.isArray(wing.rewards) ? wing.rewards : [];

    for (let i = 0; i < rewards.length; i++) {
      const reward = rewards[i];
      if (!isRecord(reward)) {
        continue;
      }

      const entries = Array.isArray(reward.entries) ? reward.entries : [];
      const setCount = i + 1;

      for (const entry of entries) {
        if (!isRecord(entry)) {
          continue;
        }

        const scrollTarget = scrollTargetOf(entry);
        if (scrollTarget !== undefined) {
          addRecipeScrollSource(
            scrollTarget,
            {
              setCount,
              type: "museum_donation",
              wingId: toMuseumWingId(wingId),
            },
            recipes,
            `museum_wings/${wingId}`,
          );
          continue;
        }

        const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
        const itemId = optionalField(entry, "item", toItemId);
        const targetId = cosmeticId ?? itemId;
        if (targetId === undefined) {
          continue;
        }

        const source: Source = {
          setCount,
          type: "museum_donation",
          wingId: toMuseumWingId(wingId),
        };

        if (cosmeticId === undefined) {
          accumulator.add(toItemId(targetId), source);
        } else {
          cosmeticAccumulator.add(cosmeticId, source);
        }
      }
    }
  }
};

const collectProposalSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const cutscenes = tableAt(fiddle, "cutscenes");
  if (!cutscenes) {
    return;
  }

  for (const [sceneId, scene] of childTables(cutscenes)) {
    if (!sceneId.endsWith(TEN_HEART_SUFFIX)) {
      continue;
    }

    const villagerId = toVillagerId(sceneId.slice(0, -TEN_HEART_SUFFIX.length));
    const givenItems = Array.isArray(scene.given_items) ? scene.given_items : [];

    for (const entry of givenItems) {
      if (!isRecord(entry)) {
        continue;
      }
      const itemId = optionalField(entry, "item_id", toItemId);
      if (itemId !== undefined) {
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
  const quests = tableAt(fiddle, "quests");
  if (!quests) {
    return;
  }

  const questTypeIndex = buildQuestTypeIndex(fiddle);
  for (const [nativeQuestGroup, questGroup] of childTables(quests)) {
    // Registry groups also hold an `order` array, which is no quest.
    for (const [questId, quest] of Object.entries(questGroup)) {
      if (questId === "default" || !isRecord(quest)) {
        continue;
      }

      const rewards: unknown[] = Array.isArray(quest.rewards) ? quest.rewards : [];
      processQuestRewards(
        rewards,
        questId,
        accumulator,
        cosmeticAccumulator,
        animalCosmeticAccumulator,
        recipes,
        nativeQuestGroup,
        quest,
        questTypeIndex.get(toQuestId(questId)),
      );

      const stages = Array.isArray(quest.stages) ? quest.stages : [];
      for (const stage of stages) {
        if (!isRecord(stage)) {
          continue;
        }
        const stageRewards = Array.isArray(stage.rewards) ? stage.rewards : [];
        processQuestRewards(
          stageRewards,
          questId,
          accumulator,
          cosmeticAccumulator,
          animalCosmeticAccumulator,
          recipes,
          nativeQuestGroup,
          quest,
          questTypeIndex.get(toQuestId(questId)),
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
  const renown = tableAt(fiddle, "renown");
  if (!renown) {
    return;
  }

  const rewards: unknown[] = Array.isArray(renown.rewards) ? renown.rewards : [];

  for (let i = 0; i < rewards.length; i++) {
    const reward = rewards[i];
    if (!isRecord(reward)) {
      continue;
    }
    if (typeof reward.item === "string") {
      const recipeId = recipes.recipeIdByItemId.get(reward.item);
      if (recipeId !== undefined) {
        recipes.sources.add(recipeId, { level: i + 1, type: "renown" });
      }
    }
    const cosmeticId = optionalField(reward, "cosmetic", toCosmeticId);
    const itemId = optionalField(reward, "item", toItemId);
    const targetId = cosmeticId ?? itemId;
    if (targetId === undefined) {
      continue;
    }

    const source: Source = {
      level: i + 1,
      type: "renown",
    };

    if (cosmeticId === undefined) {
      accumulator.add(toItemId(targetId), source);
    } else {
      cosmeticAccumulator.add(cosmeticId, source);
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

  const misc = tableAt(fiddle, "misc");
  const weddingAssets = misc?.wedding_assets;
  if (!Array.isArray(weddingAssets)) {
    return;
  }

  for (const cosmeticId of weddingAssets) {
    if (typeof cosmeticId === "string") {
      cosmeticAccumulator.add(toCosmeticId(cosmeticId), { type: "wedding" });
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
    if (!isRecord(reward)) {
      continue;
    }
    const scrollTarget = scrollTargetOf(reward);
    if (
      scrollTarget !== undefined &&
      ["fetch_quests", "stillwell_challenges", "story_quests", "tali_challenges"].includes(
        nativeQuestGroup,
      )
    ) {
      if (!questType) {
        throw new Error(`Unable to normalize quest type for "${questId}"`);
      }
      const itemId = firstRequiredItemId(questId, quest);
      const challengeRecipeId = hasText(itemId) ? recipes.recipeIdByItemId.get(itemId) : undefined;
      addRecipeScrollSource(
        scrollTarget,
        {
          questId: toQuestId(questId),
          questType,
          trigger: "completion",
          type: "quest",
          ...(nativeQuestGroup === "fetch_quests" && hasText(itemId)
            ? { requestedItemId: toItemId(itemId) }
            : {}),
          ...(nativeQuestGroup === "tali_challenges" && challengeRecipeId !== undefined
            ? { challengeRecipeId }
            : {}),
        },
        recipes,
        `${nativeQuestGroup}/${questId}`,
      );
    }

    const rewardItemId = optionalField(reward, "item", toItemId);
    if (rewardItemId !== undefined) {
      accumulator.add(rewardItemId, {
        questId: toQuestId(questId),
        trigger: "completion",
        type: "quest",
      });
    }

    const playerCosmeticId = optionalField(reward, "player_cosmetic", toCosmeticId);
    if (playerCosmeticId !== undefined) {
      cosmeticAccumulator.add(playerCosmeticId, {
        questId: toQuestId(questId),
        trigger: "completion",
        type: "quest",
      });
    }

    const animalCosmeticId = optionalField(reward, "animal_cosmetic", toCosmeticId);
    const animalId = optionalField(reward, "animal", toAnimalId);
    if (animalCosmeticId !== undefined && animalId !== undefined) {
      animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
        questId: toQuestId(questId),
        trigger: "completion",
        type: "quest",
      });
    }

    for (const tier of optionalField(reward, "tiers", expectRecordArray) ?? []) {
      processQuestRewards(
        optionalField(tier, "rewards", expectRecordArray) ?? [],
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
};
