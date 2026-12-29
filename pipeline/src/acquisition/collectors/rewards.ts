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
  tablesIn,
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

const DEFAULT_LOW_PRICE = 10;

type LetterRewardSource = Extract<
  Source,
  { type: "donate_item" | "letter" | "reach_day" | "ship_item" | "spouseGift" | "wedding" }
>;

const isSeason = (value: string): value is Season => SEASONS.some((season) => season === value);

const TEN_HEART_SUFFIX = "_ten_hearts";

interface RewardTargets {
  accumulator: SourceAccumulator<"items">;
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator;
  cosmeticAccumulator: SourceAccumulator<"cosmetics">;
  recipes: RecipeAcquisitionContext;
}

const collectRelationshipRewards = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
): void => {
  collectProposalSources(fiddle, accumulator);
  collectDateSources(fiddle, accumulator);
  collectEngagementSources(fiddle, accumulator);
  collectWeddingCosmeticSources(fiddle, cosmeticAccumulator);
};

const collectRewardSources = (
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
  collectRelationshipRewards(fiddle, accumulator, cosmeticAccumulator);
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

const projectBirthdayLetterSource = (
  reqs: Record<string, unknown>,
  { letterId, context }: { context: SourceFieldLocation; letterId: string },
  requirementContext: RequirementContext,
): LetterRewardSource => {
  const availability = projectLetterAvailability(reqs, context, requirementContext);
  return {
    letterId,
    trigger: "birthday",
    type: "letter",
    ...(availability ? { availability } : {}),
  };
};

const readReachedDateSource = (date: unknown, context: SourceFieldLocation): LetterRewardSource => {
  const reachedDate = expectRecord(date, context);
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
  return {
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
};

const reachedDateLetterSource = (
  date: unknown,
  context: SourceFieldLocation,
  sourceWithRemainder: (source: LetterRewardSource, key: string) => LetterRewardSource,
): LetterRewardSource => {
  try {
    const source = readReachedDateSource(date, context);
    return sourceWithRemainder(source, "reached_date");
  } catch (error) {
    throw new Error(`unparseable-reached-date: ${errorMessage(error)}`, { cause: error });
  }
};

const classifyRelationshipAndItemLetter = (
  reqs: Record<string, unknown> | undefined,
  sourceWithRemainder: (source: LetterRewardSource, key: string) => LetterRewardSource,
): LetterRewardSource | undefined => {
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
  return undefined;
};

const classifyConditionalLetter = (
  reqs: Record<string, unknown> | undefined,
  { letterId, context }: { context: SourceFieldLocation; letterId: string },
  {
    recipes,
    requirementContext,
  }: { recipes: RecipeAcquisitionContext; requirementContext: RequirementContext },
): LetterRewardSource | undefined => {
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
    return projectBirthdayLetterSource(reqs, { context, letterId }, requirementContext);
  }
  const relational = classifyRelationshipAndItemLetter(reqs, sourceWithRemainder);
  if (relational) {
    return relational;
  }
  if (reqs?.reached_date !== undefined) {
    return reachedDateLetterSource(reqs.reached_date, context, sourceWithRemainder);
  }
  return classifyConditionalLetter(reqs, { context, letterId }, { recipes, requirementContext });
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

    const addAnimalFurniture = (entry: Record<string, unknown>): void => {
      const template = optionalString(entry, "placeable");
      if (!hasText(template)) {
        return;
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
    };
    for (const entry of tablesIn(rewards)) {
      addAnimalFurniture(entry);
    }
  };

  expandRewards(misc.small_animal_festival_rewards, SMALL_ANIMAL_KINDS);
  expandRewards(misc.large_animal_festival_rewards, LARGE_ANIMAL_KINDS);
};

const readChickenStatueCosts = (fiddle: ParsedGameData, chickenStatue: Record<string, unknown>) => {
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
  const lowCost = optionalNumber(chickenMisc, "low_price") ?? DEFAULT_LOW_PRICE;
  const highCost = optionalNumber(chickenMisc, "high_price") ?? lowCost;
  return { highCost, lowCost };
};

const addChickenStatueCosmetics = (
  entry: Record<string, unknown>,
  cost: number,
  {
    animalCosmeticAccumulator,
    petCosmeticAccumulator,
  }: {
    animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator;
    petCosmeticAccumulator: SourceAccumulator<"petCosmetics">;
  },
): void => {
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
};

type ChickenStatueTargets = {
  petCosmeticAccumulator: SourceAccumulator<"petCosmetics">;
} & Omit<RewardTargets, "cosmeticAccumulator">;

const addChickenStatueRoll = (
  entry: Record<string, unknown>,
  cost: number,
  { accumulator, animalCosmeticAccumulator, petCosmeticAccumulator, recipes }: ChickenStatueTargets,
): void => {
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

  addChickenStatueCosmetics(entry, cost, { animalCosmeticAccumulator, petCosmeticAccumulator });
};

const collectChickenStatueRolls = (
  chickenStatue: Record<string, unknown>,
  { highCost, lowCost }: ReturnType<typeof readChickenStatueCosts>,
  targets: ChickenStatueTargets,
): void => {
  for (const [, tier] of childTables(chickenStatue)) {
    for (const rollKey of ["small_roll", "large_roll"]) {
      const cost = rollKey === "small_roll" ? lowCost : highCost;
      const rolls = tier[rollKey];
      for (const entry of tablesIn(rolls)) {
        addChickenStatueRoll(entry, cost, targets);
      }
    }
  }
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

  const costs = readChickenStatueCosts(fiddle, chickenStatue);

  collectChickenStatueRolls(chickenStatue, costs, {
    accumulator,
    animalCosmeticAccumulator,
    petCosmeticAccumulator,
    recipes,
  });
};

const collectDateSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const dates = tableAt(fiddle, "dates");
  if (!dates) {
    return;
  }

  const realDates = childTables(dates).filter(([dateId]) => dateId !== "default");
  for (const [dateId, dateData] of realDates) {
    const photoItem = optionalField(dateData, "photo_item", toItemId);
    if (photoItem !== undefined && photoItem !== "<n/a>") {
      accumulator.add(photoItem, {
        dateId: toDateId(dateId),
        type: "date",
      });
    }
  }
};

const collectSceneGiftSources = (
  scene: ReturnType<typeof tableAt>,
  type: "engagement" | "wedding",
  accumulator: SourceAccumulator<"items">,
): void => {
  if (scene) {
    const givenItems = Array.isArray(scene.given_items) ? scene.given_items : [];
    for (const entry of tablesIn(givenItems)) {
      const itemId = optionalField(entry, "item_id", toItemId);
      if (itemId !== undefined) {
        accumulator.add(itemId, { type });
      }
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

  collectSceneGiftSources(tableAt(cutscenes, "engagement_tutorial"), "engagement", accumulator);
  collectSceneGiftSources(tableAt(cutscenes, "wedding"), "wedding", accumulator);
};

const addFestivalItemOrCosmetic = (
  entry: Record<string, unknown>,
  source: Source,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  const itemId = optionalField(entry, "item", toItemId);
  const targetId = cosmeticId ?? itemId;
  if (targetId === undefined) {
    return;
  }

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(cosmeticId, source);
  }
};

const addFestivalAnimalCosmetic = (
  entry: Record<string, unknown>,
  source: Source,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
): boolean => {
  const animalCosmeticId = optionalField(entry, "animal_cosmetic", toCosmeticId);
  const animalId = optionalField(entry, "animal", toAnimalId);
  if (animalCosmeticId !== undefined && animalId !== undefined) {
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, source);
    return true;
  }
  return false;
};

const addFestivalStockEntry = (
  entry: Record<string, unknown>,
  {
    season,
    festivalId,
    storeId,
  }: { festivalId: string; season: Season | undefined; storeId: string },
  { accumulator, cosmeticAccumulator, animalCosmeticAccumulator, recipes }: RewardTargets,
): void => {
  const source: Source = {
    ...(season ? { availability: { seasons: [season], type: "season" as const } } : {}),
    festivalId: toFestivalId(festivalId),
    storeId: toStoreId(storeId),
    type: "festival",
  };
  const scrollTarget = scrollTargetOf(entry);
  if (scrollTarget !== undefined) {
    addRecipeScrollSource(scrollTarget, source, recipes, `festivals/${festivalId}/${storeId}`);
    return;
  }

  if (addFestivalAnimalCosmetic(entry, source, animalCosmeticAccumulator)) {
    return;
  }

  addFestivalItemOrCosmetic(entry, source, { accumulator, cosmeticAccumulator });
};

const addFestivalStock = (
  [festivalId, fest]: [string, Record<string, unknown>],
  targets: RewardTargets,
): void => {
  const stocks = tableAt(fest, "stocks");
  if (!stocks) {
    return;
  }

  const season = lookup(FESTIVAL_SEASON_MAP, festivalId);

  const realStores = Object.entries(stocks).filter(([storeId]) => storeId !== "default");
  for (const [storeId, stockData] of realStores) {
    for (const entry of tablesIn(stockData)) {
      addFestivalStockEntry(entry, { festivalId, season, storeId }, targets);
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

  const realFestivals = childTables(festivals).filter(([festivalId]) => festivalId !== "default");
  for (const [festivalId, fest] of realFestivals) {
    addFestivalStock([festivalId, fest], {
      accumulator,
      animalCosmeticAccumulator,
      cosmeticAccumulator,
      recipes,
    });
  }
};

const readLetterRewardSource = (
  [letterId, letter]: [string, Record<string, unknown>],
  fiddle: ParsedGameData,
  {
    recipes,
    requirementContext,
  }: { recipes: RecipeAcquisitionContext; requirementContext: RequirementContext },
): LetterRewardSource | undefined => {
  const reqs = tableAt(letter, "requirements");
  return classifyLetterTrigger(
    reqs,
    {
      entityId: letterId,
      fieldPath: "requirements.reached_date",
      sourcePath: sourceFileFor(fiddle, `letters.${letterId}`),
    },
    recipes,
    requirementContext,
  );
};

const addLetterRewardEntries = (
  items: unknown[],
  { letterId, source }: { letterId: string; source: LetterRewardSource },
  { accumulator, recipes }: Pick<RewardTargets, "accumulator" | "recipes">,
): void => {
  const addLetterEntry = (entry: Record<string, unknown>): void => {
    const scrollTarget = scrollTargetOf(entry);
    if (scrollTarget !== undefined) {
      addRecipeScrollSource(scrollTarget, source, recipes, `letters/${letterId}`);
      return;
    }

    const itemId = optionalField(entry, "item_name", toItemId);
    if (itemId !== undefined) {
      accumulator.add(itemId, source);
    }
  };
  for (const entry of tablesIn(items)) {
    addLetterEntry(entry);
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

  const addLetterItems = (letterId: string, letter: Record<string, unknown>): void => {
    const items = Array.isArray(letter.items) ? letter.items : [];
    if (items.length === 0) {
      return;
    }

    const source = readLetterRewardSource([letterId, letter], fiddle, {
      recipes,
      requirementContext,
    });
    if (!source) {
      return;
    }

    addLetterRewardEntries(items, { letterId, source }, { accumulator, recipes });
  };
  for (const [letterId, letter] of childTables(letters)) {
    addLetterItems(letterId, letter);
  }
};

const addMuseumItemOrCosmetic = (
  entry: Record<string, unknown>,
  { setCount, wingId }: { setCount: number; wingId: string },
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  const itemId = optionalField(entry, "item", toItemId);
  const targetId = cosmeticId ?? itemId;
  if (targetId === undefined) {
    return;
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
};

const addDonationEntries = (
  entries: unknown[],
  { setCount, wingId }: { setCount: number; wingId: string },
  {
    accumulator,
    cosmeticAccumulator,
    recipes,
  }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator" | "recipes">,
): void => {
  const addDonationEntry = (entry: Record<string, unknown>): void => {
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
      return;
    }

    addMuseumItemOrCosmetic(entry, { setCount, wingId }, { accumulator, cosmeticAccumulator });
  };
  for (const entry of tablesIn(entries)) {
    addDonationEntry(entry);
  }
};

const addMuseumWingRewards = (
  [wingId, wing]: [string, Record<string, unknown>],
  {
    accumulator,
    cosmeticAccumulator,
    recipes,
  }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator" | "recipes">,
): void => {
  const rewards: unknown[] = Array.isArray(wing.rewards) ? wing.rewards : [];

  const addDonationReward = (index: number, reward: unknown): void => {
    if (!isRecord(reward)) {
      return;
    }

    const entries = Array.isArray(reward.entries) ? reward.entries : [];
    const setCount = index + 1;

    addDonationEntries(
      entries,
      { setCount, wingId },
      { accumulator, cosmeticAccumulator, recipes },
    );
  };
  for (const [index, reward] of rewards.entries()) {
    addDonationReward(index, reward);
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
    addMuseumWingRewards([wingId, wing], { accumulator, cosmeticAccumulator, recipes });
  }
};

const addProposalSceneGifts = (
  sceneId: string,
  scene: Record<string, unknown>,
  accumulator: SourceAccumulator<"items">,
): void => {
  const villagerId = toVillagerId(sceneId.slice(0, -TEN_HEART_SUFFIX.length));
  const givenItems = Array.isArray(scene.given_items) ? scene.given_items : [];

  for (const entry of tablesIn(givenItems)) {
    const itemId = optionalField(entry, "item_id", toItemId);
    if (itemId !== undefined) {
      accumulator.add(itemId, {
        type: "proposal",
        villagerId,
      });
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

  const tenHeartScenes = childTables(cutscenes).filter(([sceneId]) =>
    sceneId.endsWith(TEN_HEART_SUFFIX),
  );
  for (const [sceneId, scene] of tenHeartScenes) {
    addProposalSceneGifts(sceneId, scene, accumulator);
  }
};

const collectQuestGroupRewards = (
  quests: Record<string, unknown>,
  questTypeIndex: ReturnType<typeof buildQuestTypeIndex>,
  { accumulator, cosmeticAccumulator, animalCosmeticAccumulator, recipes }: RewardTargets,
): void => {
  for (const [nativeQuestGroup, questGroup] of childTables(quests)) {
    const addQuestSources = (questId: string, quest: unknown): void => {
      if (questId === "default" || !isRecord(quest)) {
        return;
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
      for (const stage of tablesIn(stages)) {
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
    };
    // Registry groups also hold an `order` array, which is no quest.
    for (const [questId, quest] of Object.entries(questGroup)) {
      addQuestSources(questId, quest);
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
  collectQuestGroupRewards(quests, questTypeIndex, {
    accumulator,
    animalCosmeticAccumulator,
    cosmeticAccumulator,
    recipes,
  });
};

const addRenownRecipeSource = (
  reward: Record<string, unknown>,
  index: number,
  recipes: RecipeAcquisitionContext,
): void => {
  if (typeof reward.item === "string") {
    const recipeId = recipes.recipeIdByItemId.get(reward.item);
    if (recipeId !== undefined) {
      recipes.sources.add(recipeId, { level: index + 1, type: "renown" });
    }
  }
};

const addRenownItemOrCosmetic = (
  reward: Record<string, unknown>,
  index: number,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const cosmeticId = optionalField(reward, "cosmetic", toCosmeticId);
  const itemId = optionalField(reward, "item", toItemId);
  const targetId = cosmeticId ?? itemId;
  if (targetId === undefined) {
    return;
  }

  const source: Source = {
    level: index + 1,
    type: "renown",
  };

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(cosmeticId, source);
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

  const addRenownReward = (index: number, reward: unknown): void => {
    if (!isRecord(reward)) {
      return;
    }
    addRenownRecipeSource(reward, index, recipes);
    addRenownItemOrCosmetic(reward, index, { accumulator, cosmeticAccumulator });
  };
  for (const [index, reward] of rewards.entries()) {
    addRenownReward(index, reward);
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

interface QuestRewardContext {
  nativeQuestGroup: string;
  quest: Record<string, unknown>;
  questId: string;
  questType: QuestType | undefined;
}

const addQuestRewardScroll = (
  reward: Record<string, unknown>,
  { questId, nativeQuestGroup, quest, questType }: QuestRewardContext,
  recipes: RecipeAcquisitionContext,
): void => {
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
};

const addQuestRewardItemAndCosmetic = (
  reward: Record<string, unknown>,
  questId: string,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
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
};

const addQuestRewardAnimalCosmetic = (
  reward: Record<string, unknown>,
  questId: string,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
): void => {
  const animalCosmeticId = optionalField(reward, "animal_cosmetic", toCosmeticId);
  const animalId = optionalField(reward, "animal", toAnimalId);
  if (animalCosmeticId !== undefined && animalId !== undefined) {
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
      questId: toQuestId(questId),
      trigger: "completion",
      type: "quest",
    });
  }
};

const collectNestedQuestRewards = (
  reward: Record<string, unknown>,
  { nativeQuestGroup, quest, questId, questType }: QuestRewardContext,
  { accumulator, cosmeticAccumulator, animalCosmeticAccumulator, recipes }: RewardTargets,
): void => {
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
  for (const reward of tablesIn(rewards)) {
    addQuestRewardScroll(reward, { nativeQuestGroup, quest, questId, questType }, recipes);

    addQuestRewardItemAndCosmetic(reward, questId, { accumulator, cosmeticAccumulator });

    addQuestRewardAnimalCosmetic(reward, questId, animalCosmeticAccumulator);

    collectNestedQuestRewards(
      reward,
      { nativeQuestGroup, quest, questId, questType },
      { accumulator, animalCosmeticAccumulator, cosmeticAccumulator, recipes },
    );
  }
};

export { collectRewardSources };
