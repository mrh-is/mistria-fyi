import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { QuestId, RecipeId, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys, recordKeys } from "#lib/utils/record.js";

import { expectRecordArray, optionalString, tableAt, tablesIn } from "../data-shapes.js";
import {
  QUEST_TYPE_BY_GROUP,
  TRACKED_QUEST_GROUPS,
  firstRequiredItemId,
  forEachQuest,
} from "../extractor-helpers.js";
import { toItemId, toQuestId, toVillagerId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { isPregnancyQuest } from "../overrides/game-facts.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

/** The hearts of a married couple, who alone get these quests. */
const PREGNANCY_HEART_LEVEL = 10;

const localizeQuestName = (
  {
    tomlType,
    questId,
    quest,
  }: Readonly<{ quest: Readonly<Record<string, unknown>>; questId: string; tomlType: string }>,
  localizer: Localizer,
  localeNames: Mutable<Record<LocaleCode, Record<QuestId, string>>>,
): void => {
  const name = optionalString(quest, "name") ?? questId;
  const { values } = localizer.localizeField({
    category: `quests/${tomlType}`,
    classification: "localizable",
    englishValue: name,
    field: "name",
    id: questId,
  });
  for (const locale of LOCALE_CODES) {
    localeNames[locale][toQuestId(questId)] = values[locale];
  }
};

const readFetchQuest = (
  {
    tomlType,
    questId,
    quest,
  }: Readonly<{ quest: Readonly<Record<string, unknown>>; questId: string; tomlType: string }>,
  fiddle: ParsedGameData,
  recipeIdByItemId: ReadonlyMap<string, RecipeId> | undefined,
): TrackerData["quests"]["fetch"][QuestId] => {
  const villager = extractQuestVillager(
    questId,
    quest,
    sourceFileFor(fiddle, `quests.${tomlType}`),
  );
  const itemId = extractFetchQuestItemId(questId, quest);
  const rewardRecipeId = extractRewardRecipeId(questId, quest, {
    recipeIdByItemId,
    sourceFile: sourceFileFor(fiddle, `quests.${tomlType}`),
  });
  return {
    itemId: toItemId(itemId),
    villager,
    ...(rewardRecipeId === undefined ? {} : { rewardRecipeId }),
    sources: [],
  };
};

const readHeartQuest = (
  {
    tomlType,
    questId,
    quest,
  }: Readonly<{ quest: Readonly<Record<string, unknown>>; questId: string; tomlType: string }>,
  fiddle: ParsedGameData,
): TrackerData["quests"]["heart"][QuestId] => {
  const villager = extractQuestVillager(
    questId,
    quest,
    sourceFileFor(fiddle, `quests.${tomlType}`),
  );
  const isPregnancy = isPregnancyQuest(questId);
  return {
    heartLevel: isPregnancy ? PREGNANCY_HEART_LEVEL : 0,
    sources: [],
    villager,
  };
};

const logQuestCounts = (result: TrackerData["quests"]): void => {
  const total = Object.values(result).reduce(
    (count, group) => count + Object.keys(group).length,
    0,
  );
  const breakdown = recordKeys(result)
    .map((questType) => `${questType}: ${Object.keys(result[questType]).length}`)
    .join(", ");
  console.log(`  Quests: ${total} (${breakdown})`);
};

type QuestDrafts = {
  readonly [Type in keyof TrackerData["quests"]]: Stateful<TrackerData["quests"][Type]>;
};

const extractQuests = (
  fiddle: ParsedGameData,
  localizer: Localizer,
  recipeIdByItemId?: ReadonlyMap<string, RecipeId>,
): { localeNames: Record<LocaleCode, Record<QuestId, string>>; quests: TrackerData["quests"] } => {
  const localeNames = recordFromKeys<LocaleCode, Record<QuestId, string>>(LOCALE_CODES, () => ({}));
  const quests = tableAt(fiddle, "quests");
  if (!quests) {
    return {
      localeNames,
      quests: { cooking: {}, crown: {}, fetch: {}, heart: {}, mission: {}, story: {} },
    };
  }

  const result: QuestDrafts = {
    cooking: {},
    crown: {},
    fetch: {},
    heart: {},
    mission: {},
    story: {},
  };

  forEachQuest(fiddle, TRACKED_QUEST_GROUPS, (tomlType, questId, quest) => {
    const outputType = QUEST_TYPE_BY_GROUP[tomlType];
    localizeQuestName({ quest, questId, tomlType }, localizer, localeNames);

    if (outputType === "fetch") {
      result.fetch[toQuestId(questId)] = readFetchQuest(
        { quest, questId, tomlType },
        fiddle,
        recipeIdByItemId,
      );
    } else if (outputType === "heart") {
      result.heart[toQuestId(questId)] = readHeartQuest({ quest, questId, tomlType }, fiddle);
    } else if (outputType === "cooking") {
      const recipeId = extractCookingQuestRecipeId(questId, quest, recipeIdByItemId);
      result.cooking[toQuestId(questId)] = {
        recipeId,
        sources: [],
      };
    } else {
      result[outputType][toQuestId(questId)] = { sources: [] };
    }
  });

  logQuestCounts(result);
  return { localeNames, quests: result };
};

const extractCookingQuestRecipeId = (
  questId: string,
  quest: Readonly<Record<string, unknown>>,
  recipeIdByItemId: ReadonlyMap<string, RecipeId> | undefined,
): RecipeId => {
  const itemId = firstRequiredItemId(questId, quest);
  if (!hasText(itemId)) {
    throw new Error(`Cooking quest "${questId}" has no has_item requirement in any stage`);
  }
  const recipeId = recipeIdByItemId?.get(itemId);
  if (recipeId !== undefined) {
    return recipeId;
  }
  throw new Error(
    `Cooking quest "${questId}" requires item "${itemId}" which has no matching recipe`,
  );
};

const extractFetchQuestItemId = (
  questId: string,
  quest: Readonly<Record<string, unknown>>,
): string => {
  const itemId = firstRequiredItemId(questId, quest);
  if (hasText(itemId)) {
    return itemId;
  }
  throw new Error(`Fetch quest "${questId}" has no has_item requirement in any stage`);
};

const requireScrollRewardRecipe = (
  scrollReward: Readonly<Record<string, unknown>>,
  { questId, sourceFile }: Readonly<{ questId: string; sourceFile: string }>,
  recipeIdByItemId: ReadonlyMap<string, RecipeId> | undefined,
): RecipeId => {
  const field = "recipe_scroll" in scrollReward ? "recipe_scroll" : "crafting_scroll";
  const itemId = scrollReward[field];
  if (typeof itemId !== "string" || itemId.length === 0) {
    throw new TypeError(`Fetch quest "${questId}" has invalid ${field} in ${sourceFile}`);
  }
  const recipeId = recipeIdByItemId?.get(itemId);
  if (recipeId === undefined) {
    throw new Error(
      `Fetch quest "${questId}" rewards ${field} "${itemId}" with no matching recipe in ${sourceFile}`,
    );
  }
  return recipeId;
};

interface RewardRecipeLookup {
  readonly recipeIdByItemId: ReadonlyMap<string, RecipeId> | undefined;
  readonly sourceFile: string;
}

const extractRewardRecipeId = (
  questId: string,
  quest: Readonly<Record<string, unknown>>,
  { recipeIdByItemId, sourceFile }: RewardRecipeLookup,
): RecipeId | undefined => {
  const { rewards } = quest;
  if (!Array.isArray(rewards)) {
    return undefined;
  }
  const scrollReward = expectRecordArray(rewards, {
    entityId: questId,
    fieldPath: "rewards",
    sourcePath: sourceFile,
  }).find((reward) => "recipe_scroll" in reward || "crafting_scroll" in reward);
  if (!scrollReward) {
    return undefined;
  }
  return requireScrollRewardRecipe(scrollReward, { questId, sourceFile }, recipeIdByItemId);
};

const extractQuestVillager = (
  questId: string,
  quest: Readonly<Record<string, unknown>>,
  sourceFile: string,
): VillagerId => {
  const villager = quest.npc_for_icon ?? extractStageQueryVillager(quest);
  if (typeof villager !== "string" || villager.length === 0) {
    throw new Error(`Quest "${questId}" has no villager in ${sourceFile}`);
  }
  return toVillagerId(villager);
};

const extractStageQueryVillager = (
  quest: Readonly<Record<string, unknown>>,
): string | undefined => {
  for (const stage of tablesIn(quest.stages)) {
    for (const query of tablesIn(stage.queries)) {
      if (typeof query.npc === "string") {
        return query.npc;
      }
    }
  }
  return undefined;
};

export { extractQuests };
