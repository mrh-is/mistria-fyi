import type { QuestId, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { lookup, recordEntries } from "#lib/utils/record.js";

import type { EditableTrackerData } from "../enrich/editable-tracker-data.js";
import {
  assignEntityVisibility,
  stampStoreVisibility,
  stampVillagerVisibility,
} from "../enrich/entity-visibility.js";
import { extractHeartLevelChanges } from "../enrich/heart-level-changes.js";
import { extractCategoryVisibility } from "../enrich/quest-visibility.js";
import { extractQuestChains } from "../extract/quest-chains.js";
import { assignQuestRequirements } from "../extract/quest-requirements.js";
import { CRAFTING_STATIONS } from "../extract/recipe-menus.js";
import { isPregnancyQuest } from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { AssemblyData } from "./extract.js";
import type { FinalizedAcquisition } from "./sources.js";

const stampQuestHeartLevelChanges = (
  quests: EditableTrackerData["quests"],
  heartLevelChangesData: DeepReadonly<ReturnType<typeof extractHeartLevelChanges>>,
): void => {
  for (const [questId, changes] of recordEntries(heartLevelChangesData)) {
    const quest = lookup(quests.story, questId);
    if (quest) {
      quest.heartLevelChanges = changes;
    }
  }
};

const extractVisibilityData = (
  fiddle: ParsedGameData,
  { cutsceneQuestMap, quests }: Stateful<AssemblyData>,
) => {
  console.log("Step 3b: Extracting visibility data...");
  const questChainsRaw = extractQuestChains(fiddle);
  const heartLevelChangesData = extractHeartLevelChanges(fiddle, cutsceneQuestMap);
  const categoryVisibilityData = extractCategoryVisibility();
  stampQuestHeartLevelChanges(quests, heartLevelChangesData);
  console.log();
  return { categoryVisibilityData, questChainsRaw };
};

const indexPregnancyQuests = (quests: TrackerData["quests"]) => {
  const pregnancyQuestByVillager: Partial<Record<VillagerId, QuestId>> = {};
  for (const [questId, quest] of recordEntries(quests.heart)) {
    if (isPregnancyQuest(questId)) {
      pregnancyQuestByVillager[quest.villager] = questId;
    }
  }
  return pregnancyQuestByVillager;
};

const assembleTrackerRegistries = (
  {
    extracted,
    finalized,
    visibility,
  }: Readonly<{
    extracted: Stateful<AssemblyData>;
    finalized: FinalizedAcquisition;
    visibility: DeepReadonly<ReturnType<typeof extractVisibilityData>>;
  }>,
  version: string,
): TrackerData => {
  console.log("Step 4: Assembling tracker-data.json...");
  const pregnancyQuestByVillager = indexPregnancyQuests(extracted.quests);
  return {
    almanac: extracted.almanac,
    animals: finalized.animals,
    categoryVisibility: visibility.categoryVisibilityData,
    cosmeticSlots: extracted.cosmeticSlots,
    cosmetics: finalized.cosmetics,
    dates: extracted.dates,
    festivals: extracted.festivals,
    items: finalized.items,
    mines: extracted.mines,
    mount: extracted.mount,
    museum: extracted.museum,
    perkTierLevels: extracted.perkTierLevels,
    pets: { cosmetics: finalized.petCosmetics, skins: finalized.petSkins },
    pregnancyQuestByVillager,
    questOrder: {
      cooking: visibility.questChainsRaw.cooking,
      crown: visibility.questChainsRaw.crown,
      mission: visibility.questChainsRaw.mission,
    },
    quests: extracted.quests,
    recipes: finalized.recipes,
    renown: { rewards: extracted.renownRewards, townRanks: extracted.townRanks },
    skills: extracted.skills,
    stations: CRAFTING_STATIONS,
    stores: extracted.storesMeta,
    treasureChestTiers: extracted.treasureChestTiers,
    version,
    villagers: extracted.villagers,
  };
};

const validateStationUnlockQuests = (trackerData: TrackerData): void => {
  for (const [stationId, station] of Object.entries(trackerData.stations)) {
    if (
      station.unlockQuestId !== undefined &&
      !Object.hasOwn(trackerData.quests.story, station.unlockQuestId)
    ) {
      throw new Error(`Unknown unlock quest "${station.unlockQuestId}" for station "${stationId}"`);
    }
  }
};

const enrichTrackerData = (
  trackerData: EditableTrackerData,
  fiddle: ParsedGameData,
  {
    cutsceneQuestMap,
    questChainsRaw,
  }: Readonly<{
    cutsceneQuestMap: AssemblyData["cutsceneQuestMap"];
    questChainsRaw: ReturnType<typeof extractQuestChains>;
  }>,
): void => {
  stampVillagerVisibility(trackerData);
  stampStoreVisibility(trackerData);
  assignEntityVisibility(trackerData, fiddle, {
    cutsceneMap: cutsceneQuestMap,
    questChains: questChainsRaw,
  });
  assignQuestRequirements(fiddle, trackerData.quests, cutsceneQuestMap);
  validateStationUnlockQuests(trackerData);
};

export { assembleTrackerRegistries, enrichTrackerData, extractVisibilityData };
