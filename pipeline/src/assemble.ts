import { getDotPath, safeParse } from "valibot";

import { skillPerkIds } from "#lib/engine/perk-ids.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { TrackerDataSchema } from "#lib/types/tracker-data-schema.js";
import type { Item, ItemId, QuestId, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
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

  console.log("Step 3: Extracting tracker data...");
  const { localeNames: museumLocaleNames, museum } = extractMuseum(fiddle, localizer);
  const cutsceneQuestMap = buildCutsceneQuestMap(fiddle);
  const recipeSources = new SourceAccumulator("recipes");
  const {
    recipeIdByItemId,
    recipeMemberItems,
    recipeNameSources,
    recipes: recipeDrafts,
  } = extractRecipes(fiddle, cutsceneQuestMap, diagnostics, recipeSources);
  const {
    almanac,
    iconSpritesByItemId,
    items: itemMetadata,
    localeNames: itemLocaleNames,
  } = extractAlmanac(
    fiddle,
    localizer,
    diagnostics,
    options.reviewedItemVariants ?? ITEM_VARIANT_SETS,
  );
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
  for (const [questId, level] of extractTownRankQuestLevels(fiddle, townRanks)) {
    const quest = lookup(quests.story, questId);
    if (!quest) {
      throw new Error(`Town rank quest "${questId}" is absent from the story registry`);
    }
    quest.townRankLevel = level;
  }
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

  const requirementContext = createRequirementContext(
    tableAt(fiddle, "requirements"),
    cutsceneQuestMap,
  );
  const {
    localeNames: mountLocaleNames,
    mount,
    perkLocaleNames: mountPerkLocaleNames,
  } = extractMount(fiddle, localizer, requirementContext, new Set(skillPerkIds({ skills })));
  const allPerkLocaleNames = recordMap(perkLocaleNames, (names, locale) => ({
    ...names,
    ...mountPerkLocaleNames[locale],
  }));

  const itemSources = new SourceAccumulator("items");
  const cosmeticSources = new SourceAccumulator("cosmetics");
  const animalCosmeticSources = new AnimalCosmeticSourceAccumulator();
  const petCosmeticSources = new SourceAccumulator("petCosmetics");
  const recipeContext = {
    diagnostics,
    knownRecipeIds: new Set(Object.keys(recipeDrafts)),
    recipeIdByItemId,
    sources: recipeSources,
  };
  deriveRecipeProductSources(recipeMemberItems, itemSources);
  collectNaturalSources(fiddle, itemSources, cosmeticSources, petCosmeticSources, diagnostics);
  collectRecipeAcquisitionSources(fiddle, recipeContext, requirementContext, {
    animalCosmeticSources,
    cosmeticSources,
    itemSources,
    petCosmeticSources,
  });
  for (const recipeId of recordKeys(recipeDrafts)) {
    recipeDrafts[recipeId].sources = recipeSources.get(recipeId);
  }
  collectDefaultItemSources(fiddle, itemSources, itemMetadata);
  collectDefaultCosmeticSources(cosmeticDrafts, cosmeticSources);

  validateCosmeticExclusionSources(fiddle, cosmeticSources);
  validateItemExclusionSources(itemSources);

  const overrideDiagnostics = applyReviewedOverrides(
    itemMetadata,
    cosmeticDrafts,
    itemSources,
    cosmeticSources,
    options.reviewedOverrides ?? getReviewedOverrides(fiddle),
  );
  for (const diagnostic of overrideDiagnostics) {
    diagnostics.add({ ...diagnostic, fieldPath: `${diagnostic.namespace}.${diagnostic.targetId}` });
  }

  // Attach inline acquisition sources to cosmetics
  for (const [cosmeticId, sources] of cosmeticSources.entries()) {
    const cosmetic = lookup(cosmeticDrafts, cosmeticId);
    if (cosmetic && isNonEmptyArray(sources)) {
      cosmetic.sources = sources;
    }
  }

  // Attach sources to animal cosmetics
  for (const { animalId, cosmeticId, sources } of animalCosmeticSources.animalCosmeticEntries()) {
    const cosmetic = lookup(lookup(animalDrafts, animalId)?.cosmetics ?? {}, cosmeticId);
    if (cosmetic) {
      cosmetic.sources = [...cosmetic.sources, ...sources];
    }
  }

  // Attach sources to pet cosmetic sets
  for (const [setId, sources] of petCosmeticSources.entries()) {
    const set = lookup(petCosmeticDrafts, setId);
    if (set && isNonEmptyArray(sources)) {
      set.sources = sources;
    }
  }

  // Attach sources to pet skins by finding items with matching pet_skin_unlock field
  const petSkinItemMap = new Map<string, string>();
  forEachItem(fiddle, (itemId, item) => {
    const skinUnlock = optionalString(item, "pet_skin_unlock");
    if (hasText(skinUnlock)) {
      petSkinItemMap.set(skinUnlock, itemId);
    }
  });
  for (const [skinId, skin] of Object.entries(petSkinDrafts)) {
    const itemId = petSkinItemMap.get(skinId);
    if (hasText(itemId)) {
      const itemSrc = itemSources.get(toItemId(itemId));
      if (isNonEmptyArray(itemSrc)) {
        skin.sources = itemSrc;
      }
    }
  }

  // Every kind below promises a non-empty `SourceTuple`, so finalizing throws on the first entity
  // that has no sources rather than emitting an empty list under that type.
  const scrollUnlocks = extractRecipeScrollUnlocks(fiddle, recipeIdByItemId);
  const items: Record<ItemId, Item> = recordMap(itemMetadata, ({ category }, rawItemId) => {
    const itemId = toItemId(rawItemId);
    return {
      category,
      ...(scrollUnlocks[itemId] ? { recipeUnlocks: scrollUnlocks[itemId] } : {}),
      sources: requireSources(`items.${itemId}`, itemSources.get(itemId)),
    };
  });
  const cosmetics = finalizeSources("cosmetics", cosmeticDrafts);
  const recipeStations = assignRecipeStations(fiddle, recipeMemberItems);
  const recipes = recordMap(finalizeSources("recipes", recipeDrafts), (recipe, recipeId) => {
    const stationId = recipeStations.get(recipeId);
    if (!stationId) {
      throw new Error(`Missing crafting station for ${recipeId}`);
    }
    return { ...recipe, stationId };
  });
  const animals = recordMap(animalDrafts, (animal, animalId) => ({
    ...animal,
    cosmetics: finalizeSources(`animals.${animalId}.cosmetics`, animal.cosmetics),
  }));
  const petCosmetics = finalizeSources("pets.cosmetics", petCosmeticDrafts);
  const petSkins = finalizeSources("pets.skins", petSkinDrafts);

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

  console.log("Step 3b: Extracting visibility data...");
  const questChainsRaw = extractQuestChains(fiddle);
  const heartLevelChangesData = extractHeartLevelChanges(fiddle, cutsceneQuestMap);
  const categoryVisibilityData = extractCategoryVisibility();

  for (const [questId, changes] of recordEntries(heartLevelChangesData)) {
    const quest = lookup(quests.story, questId);
    if (quest) {
      quest.heartLevelChanges = changes;
    }
  }
  console.log();

  console.log("Step 4: Assembling tracker-data.json...");
  const pregnancyQuestByVillager: Partial<Record<VillagerId, QuestId>> = {};
  for (const [questId, quest] of recordEntries(quests.heart)) {
    if (isPregnancyQuest(questId)) {
      pregnancyQuestByVillager[quest.villager] = questId;
    }
  }

  const trackerData: TrackerData = {
    almanac,
    animals,
    categoryVisibility: categoryVisibilityData,
    cosmeticSlots,
    cosmetics,
    dates,
    festivals,
    items,
    mines,
    mount,
    museum,
    perkTierLevels,
    pets: { cosmetics: petCosmetics, skins: petSkins },
    pregnancyQuestByVillager,
    questOrder: {
      cooking: questChainsRaw.cooking,
      crown: questChainsRaw.crown,
      mission: questChainsRaw.mission,
    },
    quests,
    recipes,
    renown: { rewards: renownRewards, townRanks },
    skills,
    stations: CRAFTING_STATIONS,
    stores: storesMeta,
    treasureChestTiers,
    version: options.version,
    villagers,
  };

  stampVillagerVisibility(trackerData);
  stampStoreVisibility(trackerData);
  assignEntityVisibility(trackerData, cutsceneQuestMap, fiddle, questChainsRaw);
  assignQuestRequirements(fiddle, trackerData.quests, cutsceneQuestMap);
  for (const [stationId, station] of Object.entries(trackerData.stations)) {
    if (
      station.unlockQuestId !== undefined &&
      !Object.hasOwn(trackerData.quests.story, station.unlockQuestId)
    ) {
      throw new Error(`Unknown unlock quest "${station.unlockQuestId}" for station "${stationId}"`);
    }
  }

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

  return {
    entitySpriteCandidates: extractEntitySpriteCandidates(fiddle, trackerData),
    // Renown rewards picture items the almanac may not list, such as the Golden Treasure Box.
    iconSpritesByItemId: {
      ...renownRewardItemSprites(fiddle, trackerData),
      ...iconSpritesByItemId,
    },
    iconSpritesByVillagerId,
    localeChunks: [
      { byLocale: villagerLocaleNames, category: "villagers" },
      { byLocale: dateLocaleNames, category: "dates" },
      { byLocale: festivalLocaleNames, category: "festivals" },
      { byLocale: museumLocaleNames, category: "museum_wings" },
      { byLocale: allPerkLocaleNames, category: "perks" },
      { byLocale: petCosmeticLocaleNames, category: "pets/cosmetic_sets" },
      { byLocale: questLocaleNames, category: "quests" },
      { byLocale: skillLocaleNames, category: "skills" },
      { byLocale: spellLocaleNames, category: "spells" },
      { byLocale: storeLocaleNames, category: "stores" },
      { byLocale: animalLocaleNames, category: "animals" },
      { byLocale: cosmeticLocaleNames, category: "cosmetics" },
      { byLocale: cosmeticSubCategoryLocaleNames, category: "cosmetics/subcategories" },
      { byLocale: uiLocaleNames, category: "ui" },
      { byLocale: mineLocaleNames, category: "mines" },
      { byLocale: mountLocaleNames, category: "mount" },
      { byLocale: townRankLocaleNames, category: "town-ranks" },
      { byLocale: itemLocaleNames, category: "items" },
      { byLocale: recipeLocaleNames, category: "recipes" },
      { byLocale: petSkinLocaleNames, category: "pets/skins" },
      { byLocale: treasureChestTierLocaleNames, category: "treasure-chest-tiers" },
      { byLocale: extractLocationNames(fiddle, localizer), category: "locations" },
    ],
    trackerData,
  };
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
