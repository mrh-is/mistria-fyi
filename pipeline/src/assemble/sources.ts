import type { TrackerData } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { isNonEmptyArray, lookup, recordKeys, recordMap } from "#lib/utils/record.js";

import { AnimalCosmeticSourceAccumulator } from "../acquisition/animal-cosmetic-source-accumulator.js";
import { collectNaturalSources } from "../acquisition/collectors/natural.js";
import { collectRecipeAcquisitionSources } from "../acquisition/collectors/recipe-acquisition.js";
import { deriveRecipeProductSources } from "../acquisition/recipe-products.js";
import { finalizeSources, requireSources } from "../acquisition/required-sources.js";
import {
  applyReviewedOverrides,
  collectDefaultCosmeticSources,
  collectDefaultItemSources,
  getReviewedOverrides,
} from "../acquisition/reviewed-overrides.js";
import { SourceAccumulator } from "../acquisition/source-accumulator.js";
import { optionalString } from "../data-shapes.js";
import { assignRecipeStations } from "../extract/recipe-menus.js";
import { extractRecipeScrollUnlocks } from "../extract/recipe-scrolls.js";
import { forEachItem } from "../extractor-helpers.js";
import { toItemId } from "../ids.js";
import {
  validateCosmeticExclusionSources,
  validateItemExclusionSources,
} from "../overrides/exclusions.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { AssemblyContext } from "./context.js";
import type { AssemblyData } from "./extract.js";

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

export { collectAssemblySources, finalizeAcquisition };
export type { FinalizedAcquisition };
