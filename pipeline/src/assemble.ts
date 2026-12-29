import { getDotPath, safeParse } from "valibot";

import { skillPerkIds } from "#lib/engine/perk-ids.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { TrackerDataSchema } from "#lib/types/tracker-data-schema.js";
import type { QuestId, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
/**
 * Assembles `tracker-data.json` and its locale chunks from an evaluated fiddle. Reads no files and
 * writes none: localization arrives through an injected {@link Localizer}, and `main.ts` owns
 * argument parsing, staging, & publishing.
 */
import {
  isNonEmptyArray,
  lookup,
  recordEntries,
  recordKeys,
  recordMap,
} from "#lib/utils/record.js";

import { AnimalCosmeticSourceAccumulator } from "./acquisition/animal-cosmetic-source-accumulator.js";
import { collectNaturalSources } from "./acquisition/collectors/natural.js";
import { collectRecipeAcquisitionSources } from "./acquisition/collectors/recipe-acquisition.js";
import { getExcludedCosmeticIds } from "./acquisition/exclusions.js";
import { collectNativeReferenceRegistries } from "./acquisition/native-references.js";
import { assertNoStockGates } from "./acquisition/pipeline-source.js";
import { deriveRecipeProductSources } from "./acquisition/recipe-products.js";
import { AcquisitionReferenceIndex } from "./acquisition/reference-index.js";
import { finalizeSources, requireSources } from "./acquisition/required-sources.js";
import {
  applyReviewedOverrides,
  collectDefaultCosmeticSources,
  collectDefaultItemSources,
  getReviewedOverrides,
} from "./acquisition/reviewed-overrides.js";
import type { ReviewedOverrides } from "./acquisition/reviewed-overrides.js";
import { REVIEWED_NON_NATIVE_REFERENCES } from "./acquisition/reviewed-references.js";
import { SourceAccumulator } from "./acquisition/source-accumulator.js";
import { validateAcquisitionSources } from "./acquisition/validate-sources.js";
import { optionalString, tableAt } from "./data-shapes.js";
import { PipelineDiagnostics } from "./diagnostics.js";
import type { ReviewedPipelineDiagnostic } from "./diagnostics.js";
import {
  assignEntityVisibility,
  extractCategoryVisibility,
  extractHeartLevelChanges,
  stampStoreVisibility,
  stampVillagerVisibility,
} from "./enrich/entity-visibility.js";
import { extractAlmanac, readAlmanacCategories } from "./extract/almanac.js";
import type { ItemIconSpriteIndex } from "./extract/almanac.js";
import { extractAnimals } from "./extract/animals.js";
import { extractCosmetics } from "./extract/cosmetics.js";
import { buildCutsceneQuestMap } from "./extract/cutscene-quest-map.js";
import { extractDates } from "./extract/dates.js";
import {
  extractEntitySpriteCandidates,
  renownRewardItemSprites,
} from "./extract/entity-sprites.js";
import type { EntitySpriteCandidates } from "./extract/entity-sprites.js";
import { extractFestivals } from "./extract/festivals.js";
import { extractLocationNames } from "./extract/locations.js";
import { extractMines } from "./extract/mines.js";
import { extractMount } from "./extract/mount.js";
import { extractMuseum } from "./extract/museum.js";
import { extractPetCosmetics, extractPetSkins } from "./extract/pets.js";
import { extractQuestChains } from "./extract/quest-chains.js";
import { assignQuestRequirements } from "./extract/quest-requirements.js";
import { extractQuests } from "./extract/quests.js";
import { CRAFTING_STATIONS, assignRecipeStations } from "./extract/recipe-menus.js";
import { extractRecipeScrollUnlocks } from "./extract/recipe-scrolls.js";
import { deriveRecipeLocaleNames, extractRecipes } from "./extract/recipes.js";
import { extractRenownRewards, extractTownRanks } from "./extract/renown.js";
import { extractSkills } from "./extract/skills.js";
import { extractStoresMeta } from "./extract/stores-meta.js";
import { extractTownRankQuestLevels } from "./extract/town-rank-quests.js";
import { extractTreasureChestTiers } from "./extract/treasure-chest-tiers.js";
import { extractVillagers } from "./extract/villagers.js";
import type { VillagerIconSpriteIndex } from "./extract/villagers.js";
import { forEachItem } from "./extractor-helpers.js";
import { toItemId } from "./ids.js";
import type { Localizer } from "./localize/localize.js";
import { APP_UI_STRINGS, extractUiStrings, tierKeys } from "./localize/ui-strings.js";
import {
  validateCosmeticExclusionSources,
  validateItemExclusionSources,
} from "./overrides/exclusions.js";
import { isPregnancyQuest } from "./overrides/game-facts.js";
import { ITEM_VARIANT_SETS } from "./overrides/item-variants.js";
import type { ItemVariantSet } from "./overrides/item-variants.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";
import { createRequirementContext } from "./parse/requirements.js";
import { REVIEWED_PIPELINE_DIAGNOSTICS } from "./reviewed-diagnostics.js";

interface AssembleOptions {
  /** Exact diagnostics this run may raise. Defaults to the installed game's reviewed list. */
  reviewedDiagnostics?: readonly ReviewedPipelineDiagnostic[];
  /** Names for same-name almanac rows. Defaults to the installed game's reviewed table. */
  reviewedItemVariants?: readonly ItemVariantSet[];
  /** Hand-reviewed acquisition sources. Defaults to the installed game's reviewed overrides. */
  reviewedOverrides?: ReviewedOverrides;
  version: string;
}

/** One `src/lib/data/locales/<tag>/<category>.json` chunk, for every locale. */
interface LocaleChunk {
  byLocale: Record<LocaleCode, Record<string, string>>;
  category: string;
}

interface AssembledTrackerData {
  /** Inputs for the optional sprite-extraction step. */
  entitySpriteCandidates: EntitySpriteCandidates;
  iconSpritesByItemId: ItemIconSpriteIndex;
  iconSpritesByVillagerId: VillagerIconSpriteIndex;
  /** Locale chunks in their staging order. */
  localeChunks: readonly LocaleChunk[];
  trackerData: TrackerData;
}

interface AssemblyContext {
  diagnostics: PipelineDiagnostics;
  fiddle: ParsedGameData;
  localizer: Localizer;
  options: AssembleOptions;
}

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
  recipeNameSources: ReturnType<typeof extractRecipes>["recipeNameSources"],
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
  quests: TrackerData["quests"],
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

type AssemblyData = ReturnType<typeof extractAssemblyData>;

const createSourceAccumulators = () => {
  const itemSources = new SourceAccumulator("items");
  const cosmeticSources = new SourceAccumulator("cosmetics");
  const animalCosmeticSources = new AnimalCosmeticSourceAccumulator();
  const petCosmeticSources = new SourceAccumulator("petCosmetics");
  return { animalCosmeticSources, cosmeticSources, itemSources, petCosmeticSources };
};

type SourceAccumulators = ReturnType<typeof createSourceAccumulators>;

const collectNativeAcquisition = (
  { diagnostics, fiddle }: AssemblyContext,
  {
    recipeDrafts,
    recipeIdByItemId,
    recipeMemberItems,
    recipeSources,
    requirementContext,
  }: AssemblyData,
  accumulators: SourceAccumulators,
): void => {
  const recipeContext = {
    diagnostics,
    knownRecipeIds: new Set(Object.keys(recipeDrafts)),
    recipeIdByItemId,
    sources: recipeSources,
  };
  deriveRecipeProductSources(recipeMemberItems, accumulators.itemSources);
  collectNaturalSources(fiddle, accumulators.itemSources, {
    cosmeticAccumulator: accumulators.cosmeticSources,
    petCosmeticAccumulator: accumulators.petCosmeticSources,
    sharedDiagnostics: diagnostics,
  });
  collectRecipeAcquisitionSources(
    fiddle,
    { recipes: recipeContext, requirements: requirementContext },
    accumulators,
  );
  for (const recipeId of recordKeys(recipeDrafts)) {
    recipeDrafts[recipeId].sources = recipeSources.get(recipeId);
  }
};

const collectAndValidateDefaults = (
  fiddle: ParsedGameData,
  { cosmeticDrafts, itemMetadata }: AssemblyData,
  { cosmeticSources, itemSources }: SourceAccumulators,
): void => {
  collectDefaultItemSources(fiddle, itemSources, itemMetadata);
  collectDefaultCosmeticSources(cosmeticDrafts, cosmeticSources);

  validateCosmeticExclusionSources(fiddle, cosmeticSources);
  validateItemExclusionSources(itemSources);
};

const applyAssemblyOverrides = (
  { diagnostics, fiddle, options }: AssemblyContext,
  { cosmeticDrafts, itemMetadata }: AssemblyData,
  { cosmeticSources, itemSources }: SourceAccumulators,
): void => {
  const overrideDiagnostics = applyReviewedOverrides(
    options.reviewedOverrides ?? getReviewedOverrides(fiddle),
    { itemAccumulator: itemSources, items: itemMetadata },
    { cosmeticAccumulator: cosmeticSources, cosmetics: cosmeticDrafts },
  );
  for (const diagnostic of overrideDiagnostics) {
    diagnostics.add({ ...diagnostic, fieldPath: `${diagnostic.namespace}.${diagnostic.targetId}` });
  }
};

const attachCosmeticSources = (
  cosmeticDrafts: AssemblyData["cosmeticDrafts"],
  cosmeticSources: SourceAccumulators["cosmeticSources"],
): void => {
  // Attach inline acquisition sources to cosmetics
  for (const [cosmeticId, sources] of cosmeticSources.entries()) {
    const cosmetic = lookup(cosmeticDrafts, cosmeticId);
    if (cosmetic && isNonEmptyArray(sources)) {
      cosmetic.sources = sources;
    }
  }
};

const attachAnimalCosmeticSources = (
  animalDrafts: AssemblyData["animalDrafts"],
  animalCosmeticSources: SourceAccumulators["animalCosmeticSources"],
): void => {
  // Attach sources to animal cosmetics
  for (const { animalId, cosmeticId, sources } of animalCosmeticSources.animalCosmeticEntries()) {
    const cosmetic = lookup(lookup(animalDrafts, animalId)?.cosmetics ?? {}, cosmeticId);
    if (cosmetic) {
      cosmetic.sources = [...cosmetic.sources, ...sources];
    }
  }
};

const attachPetCosmeticSources = (
  petCosmeticDrafts: AssemblyData["petCosmeticDrafts"],
  petCosmeticSources: SourceAccumulators["petCosmeticSources"],
): void => {
  // Attach sources to pet cosmetic sets
  for (const [setId, sources] of petCosmeticSources.entries()) {
    const set = lookup(petCosmeticDrafts, setId);
    if (set && isNonEmptyArray(sources)) {
      set.sources = sources;
    }
  }
};

const indexPetSkinItems = (fiddle: ParsedGameData) => {
  // Attach sources to pet skins by finding items with matching pet_skin_unlock field
  const petSkinItemMap = new Map<string, string>();
  forEachItem(fiddle, (itemId, item) => {
    const skinUnlock = optionalString(item, "pet_skin_unlock");
    if (hasText(skinUnlock)) {
      petSkinItemMap.set(skinUnlock, itemId);
    }
  });
  return petSkinItemMap;
};

const attachPetSkinSources = (
  fiddle: ParsedGameData,
  petSkinDrafts: AssemblyData["petSkinDrafts"],
  itemSources: SourceAccumulators["itemSources"],
): void => {
  const petSkinItemMap = indexPetSkinItems(fiddle);
  for (const [skinId, skin] of Object.entries(petSkinDrafts)) {
    const itemId = petSkinItemMap.get(skinId);
    if (hasText(itemId)) {
      const itemSrc = itemSources.get(toItemId(itemId));
      if (isNonEmptyArray(itemSrc)) {
        skin.sources = itemSrc;
      }
    }
  }
};

const collectAssemblySources = (
  context: AssemblyContext,
  extracted: AssemblyData,
): SourceAccumulators["itemSources"] => {
  const accumulators = createSourceAccumulators();
  collectNativeAcquisition(context, extracted, accumulators);
  collectAndValidateDefaults(context.fiddle, extracted, accumulators);
  applyAssemblyOverrides(context, extracted, accumulators);
  attachCosmeticSources(extracted.cosmeticDrafts, accumulators.cosmeticSources);
  attachAnimalCosmeticSources(extracted.animalDrafts, accumulators.animalCosmeticSources);
  attachPetCosmeticSources(extracted.petCosmeticDrafts, accumulators.petCosmeticSources);
  attachPetSkinSources(context.fiddle, extracted.petSkinDrafts, accumulators.itemSources);
  return accumulators.itemSources;
};

const finalizeItemSources = (
  fiddle: ParsedGameData,
  { recipeIdByItemId, itemMetadata }: AssemblyData,
  itemSources: SourceAccumulators["itemSources"],
): TrackerData["items"] => {
  const scrollUnlocks = extractRecipeScrollUnlocks(fiddle, recipeIdByItemId);
  return recordMap(itemMetadata, ({ category }, rawItemId) => {
    const itemId = toItemId(rawItemId);
    return {
      category,
      ...(scrollUnlocks[itemId] ? { recipeUnlocks: scrollUnlocks[itemId] } : {}),
      sources: requireSources(`items.${itemId}`, itemSources.get(itemId)),
    };
  });
};

const finalizeRecipes = (
  fiddle: ParsedGameData,
  { recipeMemberItems, recipeDrafts }: AssemblyData,
): TrackerData["recipes"] => {
  const recipeStations = assignRecipeStations(fiddle, recipeMemberItems);
  return recordMap(finalizeSources("recipes", recipeDrafts), (recipe, recipeId) => {
    const stationId = recipeStations.get(recipeId);
    if (!stationId) {
      throw new Error(`Missing crafting station for ${recipeId}`);
    }
    return { ...recipe, stationId };
  });
};

const logAcquisitionCounts = ({
  animals,
  cosmetics,
  items,
  petCosmetics,
  petSkins,
  recipes,
}: FinalizedAcquisition): void => {
  const totalAnimalCosmetics = Object.values(animals).reduce(
    (total, animal) => total + Object.keys(animal.cosmetics).length,
    0,
  );
  console.log(
    `  Inline sources: ${Object.keys(items).length} items, ` +
      `${Object.keys(cosmetics).length} cosmetics, ` +
      `${Object.keys(recipes).length} recipes, ` +
      `${totalAnimalCosmetics} animal cosmetics, ` +
      `${Object.keys(petCosmetics).length} pet cosmetics, ` +
      `${Object.keys(petSkins).length} pet skins`,
  );

  console.log();
};

interface FinalizedAcquisition {
  animals: TrackerData["animals"];
  cosmetics: TrackerData["cosmetics"];
  items: TrackerData["items"];
  petCosmetics: TrackerData["pets"]["cosmetics"];
  petSkins: TrackerData["pets"]["skins"];
  recipes: TrackerData["recipes"];
}

const finalizeAcquisition = (
  fiddle: ParsedGameData,
  extracted: AssemblyData,
  itemSources: SourceAccumulators["itemSources"],
): FinalizedAcquisition => {
  // Every kind below promises a non-empty `SourceTuple`, so finalizing throws on the first entity
  // that has no sources rather than emitting an empty list under that type.
  const items = finalizeItemSources(fiddle, extracted, itemSources);
  const cosmetics = finalizeSources("cosmetics", extracted.cosmeticDrafts);
  const recipes = finalizeRecipes(fiddle, extracted);
  const animals = recordMap(extracted.animalDrafts, (animal, animalId) => ({
    ...animal,
    cosmetics: finalizeSources(`animals.${animalId}.cosmetics`, animal.cosmetics),
  }));
  const petCosmetics = finalizeSources("pets.cosmetics", extracted.petCosmeticDrafts);
  const petSkins = finalizeSources("pets.skins", extracted.petSkinDrafts);
  const finalized = { animals, cosmetics, items, petCosmetics, petSkins, recipes };
  logAcquisitionCounts(finalized);
  return finalized;
};

const stampQuestHeartLevelChanges = (
  quests: TrackerData["quests"],
  heartLevelChangesData: ReturnType<typeof extractHeartLevelChanges>,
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
  { cutsceneQuestMap, quests }: AssemblyData,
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
  }: {
    extracted: AssemblyData;
    finalized: FinalizedAcquisition;
    visibility: ReturnType<typeof extractVisibilityData>;
  },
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
  trackerData: TrackerData,
  fiddle: ParsedGameData,
  {
    cutsceneQuestMap,
    questChainsRaw,
  }: {
    cutsceneQuestMap: AssemblyData["cutsceneQuestMap"];
    questChainsRaw: ReturnType<typeof extractQuestChains>;
  },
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

const validateAssembledTrackerData = (
  trackerData: TrackerData,
  { diagnostics, fiddle }: AssemblyContext,
): void => {
  // Validation is the last step before serialization: visibility assignment rewrites sources and
  // injects hard-coded quest gates, so validating any earlier would miss the emitted shape.
  diagnostics.validate();
  assertNoStockGates(trackerData);
  validateAcquisitionSources(trackerData, buildAcquisitionReferences(trackerData, fiddle));
  const validation = safeParse(TrackerDataSchema, trackerData);
  if (!validation.success) {
    throw new Error(
      `Tracker data schema validation failed:\n${validation.issues
        .map((issue) => `${getDotPath(issue) ?? "<root>"}: ${issue.message}`)
        .join("\n")}`,
    );
  }
  console.log("  Tracker data validation passed");
};

const assembleOutputs = (
  trackerData: TrackerData,
  extracted: AssemblyData,
  { fiddle, localizer }: AssemblyContext,
): AssembledTrackerData => ({
  entitySpriteCandidates: extractEntitySpriteCandidates(fiddle, trackerData),
  // Renown rewards picture items the almanac may not list, such as the Golden Treasure Box.
  iconSpritesByItemId: {
    ...renownRewardItemSprites(fiddle, trackerData),
    ...extracted.iconSpritesByItemId,
  },
  iconSpritesByVillagerId: extracted.iconSpritesByVillagerId,
  localeChunks: [
    { byLocale: extracted.villagerLocaleNames, category: "villagers" },
    { byLocale: extracted.dateLocaleNames, category: "dates" },
    { byLocale: extracted.festivalLocaleNames, category: "festivals" },
    { byLocale: extracted.museumLocaleNames, category: "museum_wings" },
    { byLocale: extracted.allPerkLocaleNames, category: "perks" },
    { byLocale: extracted.petCosmeticLocaleNames, category: "pets/cosmetic_sets" },
    { byLocale: extracted.questLocaleNames, category: "quests" },
    { byLocale: extracted.skillLocaleNames, category: "skills" },
    { byLocale: extracted.spellLocaleNames, category: "spells" },
    { byLocale: extracted.storeLocaleNames, category: "stores" },
    { byLocale: extracted.animalLocaleNames, category: "animals" },
    { byLocale: extracted.cosmeticLocaleNames, category: "cosmetics" },
    { byLocale: extracted.cosmeticSubCategoryLocaleNames, category: "cosmetics/subcategories" },
    { byLocale: extracted.uiLocaleNames, category: "ui" },
    { byLocale: extracted.mineLocaleNames, category: "mines" },
    { byLocale: extracted.mountLocaleNames, category: "mount" },
    { byLocale: extracted.townRankLocaleNames, category: "town-ranks" },
    { byLocale: extracted.itemLocaleNames, category: "items" },
    { byLocale: extracted.recipeLocaleNames, category: "recipes" },
    { byLocale: extracted.petSkinLocaleNames, category: "pets/skins" },
    { byLocale: extracted.treasureChestTierLocaleNames, category: "treasure-chest-tiers" },
    { byLocale: extractLocationNames(fiddle, localizer), category: "locations" },
  ],
  trackerData,
});

/**
 * Extracts every entity kind, attaches acquisition sources, assigns visibility, and validates the
 * result. Expects a fiddle whose expressions {@link evaluateExpressions} has already resolved.
 * Throws when diagnostics or acquisition-source validation fail, so callers never stage invalid
 * output.
 */
const assembleTrackerData = (
  fiddle: ParsedGameData,
  localizer: Localizer,
  options: AssembleOptions,
): AssembledTrackerData => {
  const diagnostics = new PipelineDiagnostics(
    options.reviewedDiagnostics ?? REVIEWED_PIPELINE_DIAGNOSTICS,
  );
  const context = { diagnostics, fiddle, localizer, options };
  const extracted = extractAssemblyData(context);
  const itemSources = collectAssemblySources(context, extracted);
  const finalized = finalizeAcquisition(fiddle, extracted, itemSources);
  const visibility = extractVisibilityData(fiddle, extracted);
  const trackerData = assembleTrackerRegistries(
    { extracted, finalized, visibility },
    options.version,
  );
  enrichTrackerData(trackerData, fiddle, {
    cutsceneQuestMap: extracted.cutsceneQuestMap,
    questChainsRaw: visibility.questChainsRaw,
  });
  validateAssembledTrackerData(trackerData, context);
  return assembleOutputs(trackerData, extracted, context);
};

/**
 * Builds the reference index from extracted registries, parsed game tables, and the explicit
 * reviewed non-native IDs. Acquisition sources never contribute IDs, so an override or collector
 * that names a nonexistent quest, monster, or location fails validation instead of registering its
 * own typo.
 */
const buildAcquisitionReferences = (
  trackerData: TrackerData,
  fiddle: ParsedGameData,
): AcquisitionReferenceIndex =>
  AcquisitionReferenceIndex.from({
    emitted: {
      cosmetics: trackerData.cosmetics,
      items: trackerData.items,
      recipes: trackerData.recipes,
    },
    excluded: {
      cosmetics: getExcludedCosmeticIds(fiddle),
    },
    native: {
      ...collectNativeReferenceRegistries(fiddle),
      animals: trackerData.animals,
      biomes: trackerData.mines.biomes,
      festivals: trackerData.festivals,
      mountAppearances: trackerData.mount.appearances,
      perks: skillPerkIds(trackerData),
      questTypes: Object.keys(trackerData.quests),
      skills: trackerData.skills,
      stores: trackerData.stores,
      villagers: trackerData.villagers,
      wings: trackerData.museum,
    },
    reviewed: { ...REVIEWED_NON_NATIVE_REFERENCES, stations: Object.keys(trackerData.stations) },
  });

export { assembleTrackerData };
export type { AssembledTrackerData, AssembleOptions, LocaleChunk };
