import type { TrackerData } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";

import type { AcquisitionReferenceIndex } from "./reference-index.js";
import type { AcquisitionSourceDiagnostic } from "./validation/diagnostics.js";
import { AcquisitionSourceValidationError, compareDiagnostics } from "./validation/diagnostics.js";
import { validateEntities } from "./validation/entities.js";
import { validateQuests } from "./validation/quests.js";
import { validateRecipeCycles } from "./validation/recipe-cycles.js";
import {
  validateAlmanac,
  validateAnimals,
  validateMount,
  validateMuseum,
  validatePets,
  validateSpells,
} from "./validation/registries.js";
import { validateVisibilityResolution } from "./validation/visibility-resolution.js";
import { validateCategoryVisibility, validateVisibilityOnly } from "./validation/visibility.js";

/**
 * The assembled tracker data the validator walks. It is the real `TrackerData` contract with no
 * cast; every field is still checked at runtime because extraction and overrides are untyped.
 */
type AcquisitionSourceAssembly = Pick<
  TrackerData,
  | "almanac"
  | "animals"
  | "categoryVisibility"
  | "cosmetics"
  | "items"
  | "mines"
  | "mount"
  | "museum"
  | "perkTierLevels"
  | "pets"
  | "quests"
  | "recipes"
  | "renown"
  | "skills"
  | "stores"
  | "villagers"
>;

const validateItemAndRecipeRegistries = (
  data: Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  validateEntities("cosmetics", data.cosmetics, {
    diagnostics,
    options: {
      missingSourceLabel: "Cosmetic",
      selfKind: "cosmetic",
    },
    references,
  });
  validateEntities("items", data.items, {
    diagnostics,
    options: {
      missingSourceLabel: "Item",
      selfKind: "item",
    },
    references,
  });
  validateEntities("recipes", data.recipes, {
    diagnostics,
    options: {
      missingSourceLabel: "Recipe",
      selfKind: "recipe",
    },
    references,
  });
};

const validateSourcedRegistries = (
  data: Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  validateAnimals(data.animals, references, diagnostics);
  validatePets(data.pets, references, diagnostics);
  validateMount(data.mount, references, diagnostics);
  validateSpells(data.mines, references, diagnostics);
  validateQuests(data.quests, references, diagnostics);
};

const validateVisibilityRegistries = (
  data: Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  validateVisibilityOnly("stores", data.stores, { diagnostics, references });
  validateVisibilityOnly("villagers", data.villagers, { diagnostics, references });
  validateCategoryVisibility(data.categoryVisibility, references, diagnostics);
  validateAlmanac(data.almanac, references, diagnostics);
  validateMuseum(data.museum, references, diagnostics);
};

const validateAcquisitionSources = (
  trackerData: AcquisitionSourceAssembly,
  references: Readonly<AcquisitionReferenceIndex>,
): void => {
  const diagnostics: AcquisitionSourceDiagnostic[] = [];
  const data = trackerData as Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>;

  validateItemAndRecipeRegistries(data, references, diagnostics);
  validateSourcedRegistries(data, references, diagnostics);
  validateVisibilityRegistries(data, references, diagnostics);
  validateRecipeCycles(data.recipes, diagnostics);
  validateVisibilityResolution(data, trackerData, diagnostics);

  diagnostics.sort(compareDiagnostics);
  if (diagnostics.length > 0) {
    throw new AcquisitionSourceValidationError(diagnostics);
  }
};

export { validateAcquisitionSources };
export type { AcquisitionSourceAssembly };
