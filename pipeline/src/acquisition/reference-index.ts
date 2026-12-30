import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

interface AcquisitionReferenceIndexInput {
  readonly emitted?: AcquisitionReferenceRegistries;
  readonly excluded?: AcquisitionReferenceRegistries;
  readonly native?: AcquisitionReferenceRegistries;
  /**
   * Reviewed IDs that no parsed table defines. Each must be absent from `emitted` & `native`; an
   * entry the game now defines is obsolete and throws, like an obsolete reviewed override.
   */
  readonly reviewed?: AcquisitionReferenceRegistries;
}

type AcquisitionReferenceKind =
  | "activity"
  | "animal"
  | "biome"
  | "cosmetic"
  | "cutscene"
  | "date"
  | "dialogueChoice"
  | "dungeonLootGroup"
  | "festival"
  | "item"
  | "letter"
  | "location"
  | "monster"
  | "mountAppearance"
  | "perk"
  | "quest"
  | "questType"
  | "recipe"
  | "skill"
  | "station"
  | "store"
  | "treasureChestTier"
  | "villager"
  | "waterType"
  | "wing";

interface AcquisitionReferenceRegistries {
  readonly activities?: ReferenceRegistry;
  readonly animals?: ReferenceRegistry;
  readonly biomes?: ReferenceRegistry;
  readonly cosmetics?: ReferenceRegistry;
  readonly cutscenes?: ReferenceRegistry;
  readonly dates?: ReferenceRegistry;
  readonly dialogueChoices?: ReferenceRegistry;
  readonly dungeonLootGroups?: ReferenceRegistry;
  readonly festivals?: ReferenceRegistry;
  readonly items?: ReferenceRegistry;
  readonly letters?: ReferenceRegistry;
  readonly locations?: ReferenceRegistry;
  readonly monsters?: ReferenceRegistry;
  readonly mountAppearances?: ReferenceRegistry;
  readonly perks?: ReferenceRegistry;
  readonly quests?: ReferenceRegistry;
  readonly questTypes?: ReferenceRegistry;
  readonly recipes?: ReferenceRegistry;
  readonly skills?: ReferenceRegistry;
  readonly stations?: ReferenceRegistry;
  readonly stores?: ReferenceRegistry;
  readonly treasureChestTiers?: ReferenceRegistry;
  readonly villagers?: ReferenceRegistry;
  readonly waterTypes?: ReferenceRegistry;
  readonly wings?: ReferenceRegistry;
}

type ReferenceRegistry = Iterable<{ id: string } | string> | Readonly<Record<string, unknown>>;

const REGISTRY_KIND = {
  activities: "activity",
  animals: "animal",
  biomes: "biome",
  cosmetics: "cosmetic",
  cutscenes: "cutscene",
  dates: "date",
  dialogueChoices: "dialogueChoice",
  dungeonLootGroups: "dungeonLootGroup",
  festivals: "festival",
  items: "item",
  letters: "letter",
  locations: "location",
  monsters: "monster",
  mountAppearances: "mountAppearance",
  perks: "perk",
  questTypes: "questType",
  quests: "quest",
  recipes: "recipe",
  skills: "skill",
  stations: "station",
  stores: "store",
  treasureChestTiers: "treasureChestTier",
  villagers: "villager",
  waterTypes: "waterType",
  wings: "wing",
} as const satisfies Record<keyof AcquisitionReferenceRegistries, AcquisitionReferenceKind>;

class AcquisitionReferenceIndex {
  readonly #excluded = emptyReferenceSets();
  readonly #references = emptyReferenceSets();

  constructor(input: AcquisitionReferenceIndexInput = {}) {
    addRegistries(input.emitted, this.#references);
    addRegistries(input.native, this.#references);
    const reviewed = emptyReferenceSets();
    addRegistries(input.reviewed, reviewed);
    for (const [kind, ids] of recordEntries(reviewed)) {
      for (const id of ids) {
        if (this.#references[kind].has(id)) {
          throw new Error(
            `Obsolete reviewed reference: ${kind} ID "${id}" is now defined by game data`,
          );
        }
        this.#references[kind].add(id);
      }
    }
    addRegistries(input.excluded, this.#excluded);
  }

  static from(input: AcquisitionReferenceIndexInput): AcquisitionReferenceIndex {
    return new AcquisitionReferenceIndex(input);
  }

  has(kind: AcquisitionReferenceKind, id: string): boolean {
    return this.#references[kind].has(id);
  }

  isExcluded(kind: AcquisitionReferenceKind, id: string): boolean {
    return this.#excluded[kind].has(id);
  }
}

const addRegistries = (
  registries: AcquisitionReferenceRegistries | undefined,
  target: Mutable<Record<AcquisitionReferenceKind, Set<string>>>,
): void => {
  if (!registries) {
    return;
  }
  for (const [registryName, registry] of recordEntries(registries)) {
    const kind = REGISTRY_KIND[registryName];
    for (const id of registryIds(registryName, registry)) {
      target[kind].add(id);
    }
    if (registryName === "quests" && !isIterable(registry)) {
      for (const [groupId, group] of Object.entries(registry)) {
        if (
          typeof group === "object" &&
          group !== null &&
          !Array.isArray(group) &&
          !("name" in group)
        ) {
          target.questType.add(groupId);
        }
      }
    }
  }
};

const emptyReferenceSets = (): Record<AcquisitionReferenceKind, Set<string>> => ({
  activity: new Set(),
  animal: new Set(),
  biome: new Set(),
  cosmetic: new Set(),
  cutscene: new Set(),
  date: new Set(),
  dialogueChoice: new Set(),
  dungeonLootGroup: new Set(),
  festival: new Set(),
  item: new Set(),
  letter: new Set(),
  location: new Set(),
  monster: new Set(),
  mountAppearance: new Set(),
  perk: new Set(),
  quest: new Set(),
  questType: new Set(),
  recipe: new Set(),
  skill: new Set(),
  station: new Set(),
  store: new Set(),
  treasureChestTier: new Set(),
  villager: new Set(),
  waterType: new Set(),
  wing: new Set(),
});

const isIterable = (value: ReferenceRegistry): value is Iterable<{ id: string } | string> =>
  Symbol.iterator in value;

const registryIds = (
  registryName: keyof AcquisitionReferenceRegistries,
  registry: ReferenceRegistry,
): string[] => {
  if (!isIterable(registry)) {
    if (registryName === "quests") {
      return Object.entries(registry).flatMap(([groupId, group]) => {
        if (
          typeof group === "object" &&
          group !== null &&
          !Array.isArray(group) &&
          !("name" in group)
        ) {
          return Object.keys(group);
        }
        return [groupId];
      });
    }
    return Object.keys(registry);
  }
  return [...registry].map((entry) => (typeof entry === "string" ? entry : entry.id));
};

export { AcquisitionReferenceIndex };
export type {
  AcquisitionReferenceIndexInput,
  AcquisitionReferenceKind,
  AcquisitionReferenceRegistries,
};
