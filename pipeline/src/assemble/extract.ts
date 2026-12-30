import { skillPerkIds } from "#lib/engine/perk-ids.js";
import type { TrackerData } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { lookup, recordMap } from "#lib/utils/record.js";

import { SourceAccumulator } from "../acquisition/source-accumulator.js";
import { tableAt } from "../data-shapes.js";
import type { EditableRegistry, EditableTrackerData } from "../enrich/editable-tracker-data.js";
import { readAlmanacCategories } from "../extract/almanac-categories.js";
import { extractAlmanac } from "../extract/almanac.js";
import { extractAnimals } from "../extract/animals.js";
import { extractCosmetics } from "../extract/cosmetics.js";
import { buildCutsceneQuestMap } from "../extract/cutscene-quest-map.js";
import { extractDates } from "../extract/dates.js";
import { extractFestivals } from "../extract/festivals.js";
import { extractMines } from "../extract/mines.js";
import { extractMount } from "../extract/mount.js";
import { extractMuseum } from "../extract/museum.js";
import { extractPetCosmetics, extractPetSkins } from "../extract/pets.js";
import { extractQuests } from "../extract/quests.js";
import { deriveRecipeLocaleNames } from "../extract/recipe-names.js";
import { extractRecipes } from "../extract/recipes.js";
import { extractRenownRewards, extractTownRanks } from "../extract/renown.js";
import { extractSkills } from "../extract/skills.js";
import { extractStoresMeta } from "../extract/stores-meta.js";
import { extractTownRankQuestLevels } from "../extract/town-rank-quests.js";
import { extractTreasureChestTiers } from "../extract/treasure-chest-tiers.js";
import { extractVillagers } from "../extract/villagers.js";
import { APP_UI_STRINGS, extractUiStrings, tierKeys } from "../localize/ui-strings.js";
import { ITEM_VARIANT_SETS } from "../overrides/item-variants.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { createRequirementContext } from "../parse/requirements.js";
import type { AssemblyContext } from "./context.js";

const extractMuseumAndRecipes = ({ diagnostics, fiddle, localizer }: AssemblyContext) => {
  console.log("Step 3: Extracting tracker data...");
  const { localeNames: museumLocaleNames, museum } = extractMuseum(fiddle, localizer);
  const cutsceneQuestMap = buildCutsceneQuestMap(fiddle);
  const recipeSources = new SourceAccumulator("recipes");
  const {
    recipeIdByItemId,
    recipeMemberItems,
    recipeNameSources,
    recipes: recipeDrafts,
  } = extractRecipes(fiddle, cutsceneQuestMap, {
    sharedDiagnostics: diagnostics,
    sharedSources: recipeSources,
  });
  return {
    cutsceneQuestMap,
    museum,
    museumLocaleNames,
    recipeDrafts,
    recipeIdByItemId,
    recipeMemberItems,
    recipeNameSources,
    recipeSources,
  };
};

const extractItemRegistries = (
  { diagnostics, fiddle, localizer, options }: AssemblyContext,
  recipeNameSources: DeepReadonly<ReturnType<typeof extractRecipes>["recipeNameSources"]>,
) => {
  const {
    almanac,
    iconSpritesByItemId,
    items: itemMetadata,
    localeNames: itemLocaleNames,
  } = extractAlmanac(fiddle, localizer, {
    reviewedVariants: options.reviewedItemVariants ?? ITEM_VARIANT_SETS,
    sharedDiagnostics: diagnostics,
  });
  const recipeLocaleNames = deriveRecipeLocaleNames(recipeNameSources, itemLocaleNames);
  const { animals: animalDrafts, localeNames: animalLocaleNames } = extractAnimals(
    fiddle,
    localizer,
  );
  const { cosmetics: petCosmeticDrafts, localeNames: petCosmeticLocaleNames } = extractPetCosmetics(
    fiddle,
    localizer,
  );
  const { localeNames: petSkinLocaleNames, skins: petSkinDrafts } = extractPetSkins(
    fiddle,
    itemLocaleNames,
  );
  return {
    almanac,
    animalDrafts,
    animalLocaleNames,
    iconSpritesByItemId,
    itemLocaleNames,
    itemMetadata,
    petCosmeticDrafts,
    petCosmeticLocaleNames,
    petSkinDrafts,
    petSkinLocaleNames,
    recipeLocaleNames,
  };
};

const stampRankQuestLevels = (
  fiddle: ParsedGameData,
  quests: EditableTrackerData["quests"],
  townRanks: TrackerData["renown"]["townRanks"],
): void => {
  for (const [questId, level] of extractTownRankQuestLevels(fiddle, townRanks)) {
    const quest = lookup(quests.story, questId);
    if (!quest) {
      throw new Error(`Town rank quest "${questId}" is absent from the story registry`);
    }
    quest.townRankLevel = level;
  }
};

const extractPeopleAndProgress = (
  { fiddle, localizer }: AssemblyContext,
  recipeIdByItemId: ReturnType<typeof extractRecipes>["recipeIdByItemId"],
) => {
  const {
    iconSpritesByVillagerId,
    localeNames: villagerLocaleNames,
    villagers,
  } = extractVillagers(fiddle, localizer);
  const {
    cosmetics: cosmeticDrafts,
    cosmeticSlots,
    localeNames: cosmeticLocaleNames,
    subCategoryLocaleNames: cosmeticSubCategoryLocaleNames,
  } = extractCosmetics(fiddle, localizer);
  const {
    localeNames: skillLocaleNames,
    perkLocaleNames,
    perkTierLevels,
    skills,
  } = extractSkills(fiddle, localizer);
  const { localeNames: townRankLocaleNames, townRanks } = extractTownRanks(fiddle, localizer);
  const renownRewards = extractRenownRewards(fiddle, townRanks.at(-1)?.levels.end ?? 0);
  const { localeNames: questLocaleNames, quests } = extractQuests(
    fiddle,
    localizer,
    recipeIdByItemId,
  );
  stampRankQuestLevels(fiddle, quests, townRanks);
  return {
    cosmeticDrafts,
    cosmeticLocaleNames,
    cosmeticSlots,
    cosmeticSubCategoryLocaleNames,
    iconSpritesByVillagerId,
    perkLocaleNames,
    perkTierLevels,
    questLocaleNames,
    quests,
    renownRewards,
    skillLocaleNames,
    skills,
    townRankLocaleNames,
    townRanks,
    villagerLocaleNames,
    villagers,
  };
};

const extractWorldRegistries = ({ fiddle, localizer }: AssemblyContext) => {
  const {
    biomeLocaleNames: mineLocaleNames,
    mines,
    spellLocaleNames,
  } = extractMines(fiddle, localizer);
  const { localeNames: storeLocaleNames, stores: storesMeta } = extractStoresMeta(
    fiddle,
    localizer,
  );
  const { dates, localeNames: dateLocaleNames } = extractDates(fiddle, localizer);
  const { festivals, localeNames: festivalLocaleNames } = extractFestivals(fiddle, localizer);
  const { localeNames: treasureChestTierLocaleNames, tiers: treasureChestTiers } =
    extractTreasureChestTiers(fiddle, localizer);
  return {
    dateLocaleNames,
    dates,
    festivalLocaleNames,
    festivals,
    mineLocaleNames,
    mines,
    spellLocaleNames,
    storeLocaleNames,
    storesMeta,
    treasureChestTierLocaleNames,
    treasureChestTiers,
  };
};

const extractTrackerUiNames = (
  { fiddle, localizer }: AssemblyContext,
  animalDrafts: ReturnType<typeof extractAnimals>["animals"],
) => {
  const maxVariantTiers = Math.max(
    0,
    ...Object.values(animalDrafts).map((animal) => animal.variantTiers.length),
  );
  const { localeNames: uiLocaleNames } = extractUiStrings(fiddle, localizer, [
    ...APP_UI_STRINGS,
    ...readAlmanacCategories(fiddle).map((category) => ({
      id: category.key,
      miscLocalKey: category.localKey,
    })),
    ...tierKeys(maxVariantTiers),
  ]);
  return uiLocaleNames;
};

const extractMountAndRequirements = (
  { fiddle, localizer }: AssemblyContext,
  cutsceneQuestMap: ReturnType<typeof buildCutsceneQuestMap>,
  { skills, perkLocaleNames }: Pick<ReturnType<typeof extractSkills>, "perkLocaleNames" | "skills">,
) => {
  const requirementContext = createRequirementContext(
    tableAt(fiddle, "requirements"),
    cutsceneQuestMap,
  );
  const {
    localeNames: mountLocaleNames,
    mount,
    perkLocaleNames: mountPerkLocaleNames,
  } = extractMount(fiddle, localizer, {
    requirementContext,
    skillPerkIds: new Set(skillPerkIds({ skills })),
  });
  const allPerkLocaleNames = recordMap(perkLocaleNames, (names, locale) => ({
    ...names,
    ...mountPerkLocaleNames[locale],
  }));
  return { allPerkLocaleNames, mount, mountLocaleNames, requirementContext };
};

const extractAssemblyData = (context: AssemblyContext) => {
  const recipeData = extractMuseumAndRecipes(context);
  const itemData = extractItemRegistries(context, recipeData.recipeNameSources);
  const people = extractPeopleAndProgress(context, recipeData.recipeIdByItemId);
  const world = extractWorldRegistries(context);
  const uiLocaleNames = extractTrackerUiNames(context, itemData.animalDrafts);
  const mountData = extractMountAndRequirements(context, recipeData.cutsceneQuestMap, people);
  return { ...recipeData, ...itemData, ...people, ...world, ...mountData, uiLocaleNames };
};

type ExtractedData = ReturnType<typeof extractAssemblyData>;

type DraftKey = "cosmeticDrafts" | "petCosmeticDrafts" | "petSkinDrafts" | "recipeDrafts";

/** What extraction found. Assembly adds sources to the drafts, & heart level changes to quests. */
type AssemblyData = {
  readonly [Key in DraftKey]: EditableRegistry<ExtractedData[Key]>;
} & { readonly quests: EditableTrackerData["quests"] } & Omit<ExtractedData, "quests" | DraftKey>;

export { extractAssemblyData };
export type { AssemblyData };
