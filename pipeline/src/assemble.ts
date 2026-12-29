/**
 * Assembles `tracker-data.json` and its locale chunks from an evaluated fiddle. Reads no files and
 * writes none: localization arrives through an injected {@link Localizer}, and `main.ts` owns
 * argument parsing, staging, & publishing.
 */
import type { TrackerData } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { AssembleOptions, AssembledTrackerData, AssemblyContext } from "./assemble/context.js";
import type { AssemblyData } from "./assemble/extract.js";
import { extractAssemblyData } from "./assemble/extract.js";
import {
  assembleTrackerRegistries,
  enrichTrackerData,
  extractVisibilityData,
} from "./assemble/registries.js";
import { collectAssemblySources, finalizeAcquisition } from "./assemble/sources.js";
import { validateAssembledTrackerData } from "./assemble/validate.js";
import { PipelineDiagnostics } from "./diagnostics.js";
import {
  extractEntitySpriteCandidates,
  renownRewardItemSprites,
} from "./extract/entity-sprites.js";
import { extractLocationNames } from "./extract/locations.js";
import type { Localizer } from "./localize/localize.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";
import { REVIEWED_PIPELINE_DIAGNOSTICS } from "./reviewed-diagnostics.js";

const assembleOutputs = (
  trackerData: TrackerData,
  extracted: Stateful<AssemblyData>,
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

export { assembleTrackerData };
