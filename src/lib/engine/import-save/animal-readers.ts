import { trackerData } from "#lib/data/index.js";
import type {
  AnimalVariantId,
  CosmeticId,
  MountAppearanceId,
  TrackerData,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { hasKey, recordEntries, recordKeys } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import type { DiagnosticIdSource } from "../diagnostic-id-sources.js";
import type { SaveSection } from "../save-bundle.js";
import type { Collector } from "./collector.js";
import type { FieldKey } from "./extraction.js";
import type { SectionReader } from "./section-reader.js";
import { knownIdSet, readScalar } from "./section-reader.js";

/** `obj_horse_statue.gml` plays this scene as it grants the Mistmare, its default appearance. */
const MISTMARE_REVEAL_CUTSCENE = "reveal_mistmare";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own ID, which import-save.test.ts expects in the imported appearances
const MISTMARE_APPEARANCE = "mistmare" as MountAppearanceId;

const isMountAppearance = (id: string): id is MountAppearanceId =>
  Object.hasOwn(trackerData.mount.appearances, id);

const readMistmare = (
  gamedata: SectionReader,
  facts: SaveSection | undefined,
  collector: Collector,
) => {
  // The game files the mount's appearances under the horse's variant unlocks, beside the breeds.
  // Unlike absence from an uncatalogued scene list, the explicit 0/1 fact establishes a removal.
  const revealed = readScalar(
    facts?.cutscene_seen_reveal_mistmare,
    {
      field: "mountAppearances",
      isValid: (value): value is boolean | number =>
        value === true || value === false || value === 0 || value === 1,
      path: "gamedata.t2_world_facts.cutscene_seen_reveal_mistmare",
    },
    collector,
  );
  const sceneHistory =
    revealed === undefined ? gamedata.stringList("scene_history", ["mountAppearances"]) : undefined;
  const mountAppearances = new Set<MountAppearanceId>();
  if (
    revealed === true ||
    revealed === 1 ||
    sceneHistory?.includes(MISTMARE_REVEAL_CUTSCENE) === true
  ) {
    mountAppearances.add(MISTMARE_APPEARANCE);
  }
  return { mountAppearances, revealed, sceneHistory };
};

const variantFields = ["animals", "mountAppearances"] as const;

const addAnimalVariant = (variant: string, target: AnimalVariantTarget, collector: Collector) => {
  const { matched, mountAppearances, path, validVariants } = target;
  if (hasMember(validVariants, variant)) {
    matched.add(variant);
  } else if (isMountAppearance(variant)) {
    mountAppearances.add(variant);
  } else {
    collector.report({ code: "unknown-id", id: variant, path }, variantFields);
  }
};

interface AnimalVariantTarget {
  readonly matched: Mutable<Set<AnimalVariantId>>;
  readonly mountAppearances: Mutable<Set<MountAppearanceId>>;
  readonly path: DiagnosticIdSource;
  readonly validVariants: ReadonlySet<AnimalVariantId>;
}

const readAnimalVariants = (
  animalId: keyof TrackerData["animals"],
  inputs: Readonly<{
    byAnimal: Readonly<Record<string, readonly string[]>> | undefined;
    mountAppearances: Mutable<Set<MountAppearanceId>>;
  }>,
  collector: Collector,
) => {
  const { byAnimal, mountAppearances } = inputs;
  const animal = trackerData.animals[animalId];
  const path = `player.animal_variant_unlocks.${animalId}` as const;
  const validVariants = new Set(animal.variantTiers.flatMap((tier) => recordKeys(tier)));
  const matched = new Set<AnimalVariantId>(
    animal.variantTiers.flatMap((tier) =>
      recordKeys(tier).filter((id) => tier[id].source.type === "default"),
    ),
  );
  if (byAnimal && !Object.hasOwn(byAnimal, animalId)) {
    collector.report({ code: "absent", path }, variantFields);
  }
  for (const variant of byAnimal?.[animalId] ?? []) {
    addAnimalVariant(variant, { matched, mountAppearances, path, validVariants }, collector);
  }
  return matched;
};

const readAnimals = (
  player: SectionReader,
  mountAppearances: Mutable<Set<MountAppearanceId>>,
  collector: Collector,
) => {
  // ── Animal variants ──
  // Mount appearances share these lists (the horse's, in practice), so anything that leaves a list
  // unread (an absent list, an unrecognized animal key, or an unrecognized ID) concerns both fields.
  // NewGame seeds each animal's default variants even before the player owns one of that breed, so
  // they're credited whether or not the save's lists are readable. They never make the field
  // complete on their own: an unread list still leaves it `unknown`.
  const byAnimal = player.stringListRecord("animal_variant_unlocks", variantFields);
  const animals: Mutable<ProgressState["animals"]> = {};
  for (const animalId of recordKeys(trackerData.animals)) {
    animals[animalId] = readAnimalVariants(animalId, { byAnimal, mountAppearances }, collector);
  }
  if (byAnimal) {
    reportUnknownAnimals(
      byAnimal,
      { fields: variantFields, path: "player.animal_variant_unlocks" },
      collector,
    );
  }
  return { animals, byAnimal };
};

const readAnimalCosmetics = (player: SectionReader, collector: Collector) => {
  const byAnimal = player.stringListRecord("animal_cosmetic_unlocks", ["animalCosmetics"]);
  if (!byAnimal) {
    return;
  }
  const animalCosmetics: Mutable<ProgressState["animalCosmetics"]> = {};
  for (const [animalId, animal] of recordEntries(trackerData.animals)) {
    animalCosmetics[animalId] = readCosmeticsForAnimal({ animal, animalId, byAnimal }, collector);
  }
  reportUnknownAnimals(
    byAnimal,
    { fields: ["animalCosmetics"], path: "player.animal_cosmetic_unlocks" },
    collector,
  );
  return animalCosmetics;
};

const readCosmeticsForAnimal = (
  {
    animal,
    animalId,
    byAnimal,
  }: Readonly<{
    animal: TrackerData["animals"][keyof TrackerData["animals"]];
    animalId: keyof TrackerData["animals"];
    byAnimal: Readonly<Record<string, readonly string[]>>;
  }>,
  collector: Collector,
): Set<CosmeticId> => {
  const path = `player.animal_cosmetic_unlocks.${animalId}` as const;
  if (!Object.hasOwn(byAnimal, animalId)) {
    collector.report({ code: "absent", path }, ["animalCosmetics"]);
  }
  return (
    knownIdSet<CosmeticId>(
      byAnimal[animalId] ?? [],
      { field: "animalCosmetics", isTracked: (id) => hasKey(animal.cosmetics, id), path },
      collector,
    ) ?? new Set()
  );
};

/** Reports each animal a per-animal record names that the tracker doesn't know. */
const reportUnknownAnimals = (
  byAnimal: Readonly<Record<string, readonly string[]>>,
  { fields, path }: Readonly<{ fields: readonly FieldKey[]; path: DiagnosticIdSource }>,
  collector: Collector,
): void => {
  for (const animalId of Object.keys(byAnimal)) {
    if (!Object.hasOwn(trackerData.animals, animalId)) {
      collector.report({ code: "unknown-id", id: animalId, path }, fields);
    }
  }
};

export { readAnimalCosmetics, readAnimals, readMistmare };
