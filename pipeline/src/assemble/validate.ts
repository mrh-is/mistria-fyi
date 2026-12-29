import { getDotPath, safeParse } from "valibot";

import { skillPerkIds } from "#lib/engine/perk-ids.js";
import { TrackerDataSchema } from "#lib/types/tracker-data-schema.js";
import type { TrackerData } from "#lib/types/tracker-data.js";

import { getExcludedCosmeticIds } from "../acquisition/exclusions.js";
import { collectNativeReferenceRegistries } from "../acquisition/native-references.js";
import { assertNoStockGates } from "../acquisition/pipeline-source.js";
import { AcquisitionReferenceIndex } from "../acquisition/reference-index.js";
import { REVIEWED_NON_NATIVE_REFERENCES } from "../acquisition/reviewed-references.js";
import { validateAcquisitionSources } from "../acquisition/validate-sources.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { AssemblyContext } from "./context.js";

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

export { validateAssembledTrackerData };
