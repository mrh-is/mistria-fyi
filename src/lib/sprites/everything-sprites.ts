import { trackerData } from "#lib/data/index.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import { recipePlacements } from "#lib/engine/projections/recipes.js";
import { NO_ART_ROW_KINDS, noArtEntityReason } from "#lib/sprites/no-art.js";
import { itemSprite } from "#lib/sprites/sprite-url.js";
import type { SpriteKind, SpriteRef } from "#lib/sprites/sprite-url.js";
import type { AnimalId, ItemId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { hasKey, recordKeys } from "#lib/utils/record.js";

/** The report category of each Everything row kind, with the category it's listed under. */
const EVERYTHING_ROW_CATEGORIES = {
  "almanac-item": "almanac",
  "animal-cosmetics": "animals",
  "animal-variants": "animals",
  cosmetic: "cosmetics",
  "mount-appearance": "animals",
  "mount-perk": "animals",
  "museum-item": "museum",
  "pet-cosmetic": "animals",
  "pet-skin": "animals",
  quest: "quests",
  recipe: "recipes",
  spell: "mines",
} as const satisfies Record<string, CategoryKey>;

type EverythingRowKind = keyof typeof EVERYTHING_ROW_CATEGORIES;

/** What a row's sprite slot shows: the game's art, or the designed placeholder & why. */
type RowArt =
  | { readonly kind: "none"; readonly reason: string }
  | { readonly kind: "sprite"; readonly sprite: SpriteRef };

/** The sprite kind each row kind draws from, keyed by the row's own ID. */
const ENTITY_SPRITE_KINDS = {
  "almanac-item": "items",
  "animal-cosmetics": "animal-cosmetics",
  "animal-variants": "animal-variants",
  cosmetic: "cosmetics",
  "mount-appearance": "mount-appearances",
  "mount-perk": "mount-perks",
  "museum-item": "items",
  "pet-cosmetic": "pet-cosmetics",
  "pet-skin": "pet-skins",
  spell: "spells",
} as const satisfies Partial<Record<EverythingRowKind, SpriteKind>>;

let recipeItems: Map<string, ItemId> | undefined;

/** The almanac item a recipe makes, as the Recipes page pictures it. */
const recipeItem = (recipeId: string): ItemId | undefined => {
  if (!recipeItems) {
    recipeItems = new Map();
    for (const { recipes } of recipePlacements()) {
      for (const { itemId, recipeId: id } of recipes) {
        if (!recipeItems.has(id)) {
          recipeItems.set(id, itemId);
        }
      }
    }
  }
  return recipeItems.get(recipeId);
};

/**
 * The art for one Everything row, or undefined when the row has neither a sprite nor a no-art
 * entry: a gap the sprite coverage test reports.
 */
const everythingRowArt = (kind: EverythingRowKind, id: string): RowArt | undefined => {
  if (hasKey(NO_ART_ROW_KINDS, kind)) {
    return { kind: "none", reason: NO_ART_ROW_KINDS[kind] };
  }
  if (kind === "recipe") {
    const itemId = recipeItem(id);
    return itemId === undefined ? undefined : { kind: "sprite", sprite: itemSprite(itemId) };
  }
  const spriteKind = ENTITY_SPRITE_KINDS[kind];
  const reason = noArtEntityReason(spriteKind, id);
  if (hasText(reason)) {
    return { kind: "none", reason };
  }
  return { kind: "sprite", sprite: { id, kind: spriteKind } };
};

/** One Everything row's identity & art, for the coverage report. */
interface EverythingSpriteRow {
  readonly art: RowArt | undefined;
  readonly category: CategoryKey;
  readonly id: string;
  readonly kind: EverythingRowKind;
}

type RowIdentity = Pick<EverythingSpriteRow, "id" | "kind">;

const identities = (kind: EverythingRowKind, ids: readonly string[]): RowIdentity[] =>
  ids.map((id) => ({ id, kind }));

const animalIdentities = (animalId: AnimalId): RowIdentity[] => {
  const { cosmetics, variantTiers } = trackerData.animals[animalId];
  const ids = (keys: readonly string[]): string[] => keys.map((key) => `${animalId}/${key}`);
  return [
    ...identities("animal-variants", ids(variantTiers.flatMap((tier) => recordKeys(tier)))),
    ...identities("animal-cosmetics", ids(recordKeys(cosmetics))),
  ];
};

/**
 * Every row Everything can list, from the tracker data alone. `buildSourceChecklist` lists the same
 * rows through each category's projection; its test keeps the two in step.
 */
const everythingSpriteRows = (): EverythingSpriteRow[] => {
  const { almanac, cosmetics, mines, mount, museum, pets, quests, recipes } = trackerData;
  const almanacIds = Object.values(almanac).flatMap(({ items }) =>
    items.map(({ itemIds }) => itemIds[0]),
  );
  const museumIds = Object.values(museum)
    .flatMap(({ sets }) => Object.values(sets))
    .flatMap(({ items }) => items);
  const rows = [
    ...identities("almanac-item", almanacIds),
    ...identities("museum-item", museumIds),
    ...identities("recipe", recordKeys(recipes)),
    ...identities("cosmetic", recordKeys(cosmetics)),
    ...recordKeys(trackerData.animals).flatMap((id) => animalIdentities(id)),
    ...identities("mount-appearance", recordKeys(mount.appearances)),
    ...identities("mount-perk", recordKeys(mount.perks)),
    ...identities("pet-cosmetic", recordKeys(pets.cosmetics)),
    ...identities("pet-skin", recordKeys(pets.skins)),
    ...identities(
      "quest",
      Object.values(quests).flatMap((group) => Object.keys(group)),
    ),
    ...identities("spell", recordKeys(mines.spells)),
  ];
  const unique = new Map(rows.map((row) => [`${row.kind}:${row.id}`, row]));
  return [...unique.values()].map(({ id, kind }) => ({
    art: everythingRowArt(kind, id),
    category: EVERYTHING_ROW_CATEGORIES[kind],
    id,
    kind,
  }));
};

/** Every sprite Everything & the Renown rewards request, as `<kind>/<id>` keys, sorted. */
const everythingSpriteKeys = (): string[] => {
  const keys = new Set<string>();
  for (const { art } of everythingSpriteRows()) {
    if (art?.kind === "sprite") {
      keys.add(`${art.sprite.kind}/${art.sprite.id}`);
    }
  }
  for (const { sprite } of renownRewardSprites()) {
    if (sprite) {
      keys.add(`${sprite.kind}/${sprite.id}`);
    }
  }
  return [...keys].toSorted();
};

interface RenownRewardSprite {
  readonly id: string;
  readonly level: number;
  readonly sprite?: SpriteRef;
}

/** Each Renown level's non-money reward with the sprite it shows; levels count from 1. */
const renownRewardSprites = (): RenownRewardSprite[] =>
  trackerData.renown.rewards.flatMap((reward, index): RenownRewardSprite[] => {
    const level = index + 1;
    if (reward.type === "item") {
      return [{ id: reward.itemId, level, sprite: itemSprite(reward.itemId) }];
    }
    if (reward.type === "cosmetic") {
      const art = everythingRowArt("cosmetic", reward.cosmeticId);
      return [
        {
          id: reward.cosmeticId,
          level,
          ...(art?.kind === "sprite" ? { sprite: art.sprite } : {}),
        },
      ];
    }
    return [];
  });

export {
  EVERYTHING_ROW_CATEGORIES,
  everythingRowArt,
  everythingSpriteKeys,
  everythingSpriteRows,
  renownRewardSprites,
};
export type { EverythingRowKind, EverythingSpriteRow, RenownRewardSprite, RowArt };
