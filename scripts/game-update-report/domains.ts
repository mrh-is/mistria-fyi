import type { TrackerData } from "#lib/types/tracker-data.js";
import type { Entries } from "#scripts/game-update-report/entries";
import {
  arrayOf,
  entriesOf,
  idOf,
  isRecord,
  nested,
  record,
  uniqueEntries,
} from "#scripts/game-update-report/entries";

interface Domain {
  readonly entries: (data: Readonly<Record<string, unknown>>) => Entries;
  readonly name: string;
}

/** Mines biomes by ID; an older version without biomes has none. */
const minesBiomes = (data: Readonly<Record<string, unknown>>): Entries => {
  const { biomes } = record(data.mines, "mines");
  if (biomes === undefined) {
    return new Map();
  }
  return uniqueEntries(
    arrayOf(biomes, "mines.biomes").map((biome): [string, unknown] => [
      idOf(record(biome, "mines.biomes").id, "mines.biomes[].id"),
      biome,
    ]),
    "mines biome",
  );
};

/** `skill/perk` for every perk in every tier of every skill. */
const perks = (data: Readonly<Record<string, unknown>>): Entries =>
  uniqueEntries(
    Object.entries(record(data.skills, "skills")).flatMap(([skillId, skill]) =>
      arrayOf(
        record(skill, `skills.${skillId}`).perkTiers ?? [],
        `skills.${skillId}.perkTiers`,
      ).flatMap((tier) =>
        Object.entries(record(tier, `skills.${skillId}.perkTiers`)).map(
          ([perkId, perk]): [string, unknown] => [`${skillId}/${perkId}`, perk],
        ),
      ),
    ),
    "perk",
  );

/** `wing/set/item` for every item in every museum set. */
const museumSetMembers = (data: Readonly<Record<string, unknown>>): Entries =>
  uniqueEntries(
    [...nested(data.museum, "museum", (wing) => record(wing, "wing").sets)].flatMap(
      ([setPath, set]) =>
        arrayOf(record(set, `museum.${setPath}`).items, `museum.${setPath}.items`).map(
          (itemId): [string, unknown] => [
            `${setPath}/${idOf(itemId, `museum.${setPath}.items[]`)}`,
            itemId,
          ],
        ),
    ),
    "museum set member",
  );

interface AlmanacItem {
  readonly category: string;
  readonly entry: Readonly<Record<string, unknown>>;
  readonly itemIds: readonly string[];
}

const almanacItem = (category: string, item: unknown, label: string): AlmanacItem => {
  if (!isRecord(item) || !Array.isArray(item.itemIds) || item.itemIds.length === 0) {
    throw new Error(`Expected every ${label} entry to have item IDs.`);
  }
  const itemIds = item.itemIds.map((itemId) => idOf(itemId, `${label} item IDs`));
  return { category, entry: item, itemIds };
};

const almanacItems = (value: unknown, label: string): AlmanacItem[] =>
  Object.entries(record(value, label)).flatMap(([category, entry]) => {
    const { items } = record(entry, `${label}.${category}`);
    if (!Array.isArray(items)) {
      throw new TypeError(`Expected ${label}.${category}.items to be a list.`);
    }
    return items.map((item: unknown) => almanacItem(category, item, `${label}.${category}`));
  });

/**
 * The inventory domains, in the order the report lists them. An entry's ID is its key in the
 * tracker data, prefixed by its parent where it only has meaning inside one (`wing/set`).
 */
const DOMAINS: readonly Domain[] = [
  { entries: (data) => entriesOf(data.almanac, "almanac"), name: "almanac categories" },
  {
    // An entry's ID is its canonical (first) member, so a regrouping shows as a removal & addition.
    entries: (data) =>
      uniqueEntries(
        almanacItems(data.almanac, "almanac").map(
          ({ category, entry, itemIds }): [string, unknown] => [`${category}/${itemIds[0]}`, entry],
        ),
        "almanac entry",
      ),
    name: "almanac entries (canonical ID)",
  },
  {
    entries: (data) =>
      uniqueEntries(
        almanacItems(data.almanac, "almanac").flatMap(({ category, entry, itemIds }) =>
          itemIds.map((itemId): [string, unknown] => [`${category}/${itemId}`, entry]),
        ),
        "almanac member",
      ),
    name: "almanac members",
  },
  { entries: (data) => entriesOf(data.animals, "animals"), name: "animals" },
  {
    entries: (data) =>
      nested(data.animals, "animals", (animal) => record(animal, "animal").cosmetics),
    name: "animal cosmetics",
  },
  {
    entries: (data) =>
      uniqueEntries(
        Object.entries(record(data.animals, "animals")).flatMap(([animalId, animal]) => {
          const tiers = record(animal, `animals.${animalId}`).variantTiers;
          if (!Array.isArray(tiers)) {
            throw new TypeError(`Expected animals.${animalId}.variantTiers.`);
          }
          return tiers.flatMap((tier) =>
            Object.entries(record(tier, `animals.${animalId}.variantTiers`)).map(
              ([variantId, variant]): [string, unknown] => [`${animalId}/${variantId}`, variant],
            ),
          );
        }),
        "animal variant",
      ),
    name: "animal variants",
  },
  { entries: (data) => entriesOf(data.cosmetics, "cosmetics"), name: "cosmetics" },
  { entries: (data) => entriesOf(data.cosmeticSlots, "cosmeticSlots"), name: "cosmetic slots" },
  { entries: (data) => entriesOf(data.dates, "dates"), name: "dates" },
  { entries: (data) => entriesOf(data.festivals, "festivals"), name: "festivals" },
  { entries: (data) => entriesOf(data.items, "items"), name: "items" },
  { entries: minesBiomes, name: "mines biomes" },
  {
    entries: (data) => entriesOf(record(data.mines, "mines").spells, "mines.spells"),
    name: "mines spells",
  },
  {
    entries: (data) => entriesOf(record(data.mount, "mount").appearances, "mount.appearances"),
    name: "mount appearances",
  },
  { entries: (data) => entriesOf(data.museum, "museum"), name: "museum wings" },
  {
    entries: (data) => nested(data.museum, "museum", (wing) => record(wing, "wing").sets),
    name: "museum sets",
  },
  { entries: museumSetMembers, name: "museum set members" },
  {
    entries: (data) => entriesOf(record(data.pets, "pets").cosmetics, "pets.cosmetics"),
    name: "pet cosmetics",
  },
  {
    entries: (data) => entriesOf(record(data.pets, "pets").skins, "pets.skins"),
    name: "pet skins",
  },
  {
    entries: (data) => nested(data.quests, "quests", (quests) => quests),
    name: "quests (type/ID)",
  },
  { entries: (data) => entriesOf(data.recipes, "recipes"), name: "recipes" },
  { entries: (data) => entriesOf(data.skills, "skills"), name: "skills" },
  { entries: perks, name: "perks" },
  {
    entries: (data) => entriesOf(data.stations === undefined ? {} : data.stations, "stations"),
    name: "stations",
  },
  { entries: (data) => entriesOf(data.stores, "stores"), name: "stores" },
  {
    entries: (data) => entriesOf(data.treasureChestTiers, "treasureChestTiers"),
    name: "treasure chest tiers",
  },
  { entries: (data) => entriesOf(data.villagers, "villagers"), name: "villagers" },
];

/**
 * Where each top-level `TrackerData` key is accounted for: the inventory domains it feeds, or
 * "none" for values that are not collections of IDs. Typed against the contract, so adding a key
 * to `TrackerData` fails type checking until it is classified here.
 */
const COVERAGE = {
  almanac: ["almanac categories", "almanac entries (canonical ID)", "almanac members"],
  animals: ["animals", "animal cosmetics", "animal variants"],
  categoryVisibility: "none",
  cosmeticSlots: ["cosmetic slots"],
  cosmetics: ["cosmetics"],
  dates: ["dates"],
  festivals: ["festivals"],
  items: ["items"],
  mines: ["mines biomes", "mines spells"],
  mount: ["mount appearances"],
  museum: ["museum wings", "museum sets", "museum set members"],
  perkTierLevels: "none",
  pets: ["pet cosmetics", "pet skins"],
  pregnancyQuestByVillager: "none",
  questOrder: "none",
  quests: ["quests (type/ID)"],
  recipes: ["recipes"],
  renown: "none",
  skills: ["skills", "perks"],
  stations: ["stations"],
  stores: ["stores"],
  treasureChestTiers: ["treasure chest tiers"],
  version: "none",
  villagers: ["villagers"],
} as const satisfies Record<keyof TrackerData, "none" | readonly string[]>;

/** Top-level keys whose value is a container of domains, so a key added inside one shows. */
const CONTAINERS = [
  "mines",
  "mount",
  "pets",
  "quests",
] as const satisfies readonly (keyof TrackerData)[];

export { CONTAINERS, COVERAGE, DOMAINS };
