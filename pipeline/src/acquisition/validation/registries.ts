import type { Mutable } from "#lib/utils/mutable.js";

import type { AcquisitionReferenceIndex } from "../reference-index.js";
import type { AcquisitionSourceDiagnostic, ConditionValidationContext } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { validateEntities } from "./entities.js";
import { reference, requireRecord, validateIdArray } from "./fields.js";
import { getDenseJsonArrayValues, sortedEntries } from "./json-values.js";
import { validateEntityVisibility, validateVisibility } from "./visibility.js";

const validateAlmanacCategoryVisibility = (
  categoryRecord: Readonly<Record<string, unknown>>,
  { categoryId, categoryPath }: Readonly<{ categoryId: string; categoryPath: string }>,
  {
    references,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  if (categoryRecord.visibility !== undefined) {
    validateVisibility(categoryRecord.visibility, {
      active: new Set(),
      diagnostics,
      fieldPath: `${categoryPath}.visibility`,
      references,
      source: undefined,
      targetId: categoryId,
    });
  }
};

const getAlmanacEntries = (
  categoryRecord: Readonly<Record<string, unknown>>,
  { categoryId, categoryPath }: Readonly<{ categoryId: string; categoryPath: string }>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): undefined | unknown[] => {
  const entries = getDenseJsonArrayValues(categoryRecord.items);
  if (!entries) {
    malformed("Expected an array of almanac entries", {
      diagnostics,
      fieldPath: `${categoryPath}.items`,
      targetId: categoryId,
    });
    return undefined;
  }
  return entries;
};

const validateAlmanacEntry = (
  entry: unknown,
  { categoryId, entryPath }: Readonly<{ categoryId: string; entryPath: string }>,
  {
    diagnostics,
    references,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  const entryRecord = requireRecord(entry, {
    diagnostics,
    fieldPath: entryPath,
    targetId: categoryId,
  });
  if (!entryRecord) {
    return;
  }
  validateIdArray(entryRecord.itemIds, "item", {
    diagnostics,
    fieldPath: `${entryPath}.itemIds`,
    nonEmpty: true,
    references,
    targetId: categoryId,
  });
  if ("recipeId" in entryRecord) {
    reference("recipe", entryRecord.recipeId, {
      diagnostics,
      fieldPath: `${entryPath}.recipeId`,
      references,
      targetId: categoryId,
    });
  }
};

const validateAlmanac = (
  almanac: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const categories = requireRecord(almanac, {
    diagnostics,
    fieldPath: "almanac",
    targetId: "almanac",
  });
  if (!categories) {
    return;
  }
  const validateCategory = (categoryId: string, category: unknown): void => {
    const categoryPath = `almanac.${categoryId}`;
    const categoryRecord = requireRecord(category, {
      diagnostics,
      fieldPath: categoryPath,
      targetId: categoryId,
    });
    if (!categoryRecord) {
      return;
    }
    validateAlmanacCategoryVisibility(
      categoryRecord,
      { categoryId, categoryPath },
      { diagnostics, references },
    );
    const entries = getAlmanacEntries(categoryRecord, { categoryId, categoryPath }, diagnostics);
    if (!entries) {
      return;
    }

    for (const [index, entry] of entries.entries()) {
      validateAlmanacEntry(
        entry,
        { categoryId, entryPath: `${categoryPath}.items[${index}]` },
        { diagnostics, references },
      );
    }
  };
  for (const [categoryId, category] of sortedEntries(categories)) {
    validateCategory(categoryId, category);
  }
};

const validateAnimals = (
  animals: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const record = requireRecord(animals, { diagnostics, fieldPath: "animals", targetId: "animals" });
  if (!record) {
    return;
  }
  const validateAnimal = (animalId: string, animal: unknown): void => {
    const animalPath = `animals.${animalId}`;
    reference("animal", animalId, {
      diagnostics,
      fieldPath: animalPath,
      references,
      targetId: animalId,
    });
    const animalRecord = requireRecord(animal, {
      diagnostics,
      fieldPath: animalPath,
      targetId: animalId,
    });
    if (!animalRecord) {
      return;
    }
    validateEntityVisibility(animalRecord, {
      diagnostics,
      entityPath: animalPath,
      references,
      targetId: animalId,
    });
    validateEntities(`${animalPath}.cosmetics`, animalRecord.cosmetics, {
      diagnostics,
      references,
    });
  };
  for (const [animalId, animal] of sortedEntries(record)) {
    validateAnimal(animalId, animal);
  }
};

const validateMuseum = (
  museum: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const wings = requireRecord(museum, { diagnostics, fieldPath: "museum", targetId: "museum" });
  if (!wings) {
    return;
  }
  const validateWing = (wingId: string, wing: unknown): void => {
    const wingRecord = requireRecord(wing, {
      diagnostics,
      fieldPath: `museum.${wingId}`,
      targetId: wingId,
    });
    if (!wingRecord) {
      return;
    }
    const sets = requireRecord(wingRecord.sets, {
      diagnostics,
      fieldPath: `museum.${wingId}.sets`,
      targetId: wingId,
    });
    if (!sets) {
      return;
    }
    const validateSet = (setId: string, set: unknown): void => {
      const setPath = `museum.${wingId}.sets.${setId}`;
      const setRecord = requireRecord(set, { diagnostics, fieldPath: setPath, targetId: setId });
      if (!setRecord) {
        return;
      }
      validateIdArray(setRecord.items, "item", {
        diagnostics,
        fieldPath: `${setPath}.items`,
        nonEmpty: true,
        references,
        targetId: setId,
      });
    };
    for (const [setId, set] of sortedEntries(sets)) {
      validateSet(setId, set);
    }
  };
  for (const [wingId, wing] of sortedEntries(wings)) {
    validateWing(wingId, wing);
  }
};

const validateMount = (
  mount: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const record = requireRecord(mount, { diagnostics, fieldPath: "mount", targetId: "mount" });
  if (!record) {
    return;
  }
  validateEntities("mount.appearances", record.appearances, { diagnostics, references });
  validateEntities("mount.perks", record.perks, { diagnostics, references });
};

const validatePets = (
  pets: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const record = requireRecord(pets, { diagnostics, fieldPath: "pets", targetId: "pets" });
  if (!record) {
    return;
  }
  validateEntities("pets.cosmetics", record.cosmetics, { diagnostics, references });
  validateEntities("pets.skins", record.skins, { diagnostics, references });
};

const validateSpells = (
  mines: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const record = requireRecord(mines, { diagnostics, fieldPath: "mines", targetId: "mines" });
  if (!record) {
    return;
  }
  validateEntities("mines.spells", record.spells, { diagnostics, references });
};

export {
  validateAlmanac,
  validateAnimals,
  validateMount,
  validateMuseum,
  validatePets,
  validateSpells,
};
