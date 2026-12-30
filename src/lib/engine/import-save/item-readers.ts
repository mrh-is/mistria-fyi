import { trackerData, trackerIndex } from "#lib/data/index.js";
import type {
  CosmeticId,
  ItemId,
  PerkId,
  PetCosmeticSetId,
  PetSkinId,
  RecipeId,
  SpellId,
} from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { hasKey, recordKeys, recordValues } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import { trackedPerkIds } from "../perk-ids.js";
import { isKnownItemId } from "../untracked-save-ids.js";
import type { Collector } from "./collector.js";
import type { SectionReader } from "./section-reader.js";
import { knownIdSet } from "./section-reader.js";

/** The almanac entry that lists an item, looked up by any string a save holds. */
const CANONICAL_ALMANAC_IDS: ReadonlyMap<string, ItemId> = trackerIndex.memberToCanonicalAlmanacId;

const addAlmanacItem = (id: string, almanac: Mutable<Set<ItemId>>, collector: Collector) => {
  const canonical = CANONICAL_ALMANAC_IDS.get(id);
  if (canonical !== undefined) {
    almanac.add(canonical);
  } else if (isKnownItemId(id)) {
    collector.untracked(id, ["almanac"]);
  } else {
    collector.report({ code: "unknown-id", id, path: "player.items_acquired" }, [
      "almanac",
      "almanacRecipes",
    ]);
  }
};

const readAlmanac = (itemsAcquired: readonly string[] | undefined, collector: Collector) => {
  if (!itemsAcquired) {
    return;
  }
  const almanac = new Set<ItemId>();
  for (const id of itemsAcquired) {
    addAlmanacItem(id, almanac, collector);
  }
  return almanac;
};

const addItemRecipeUnlock = (id: ItemId, recipes: Mutable<Set<RecipeId>>, collector: Collector) => {
  const recipeId = trackerData.items[id].sources.find(
    (source) => source.type === "recipe",
  )?.recipeId;
  if (recipeId === undefined) {
    collector.untracked(id, ["almanacRecipes"]);
  } else {
    recipes.add(recipeId);
  }
};

const addRecipeUnlock = (id: string, recipes: Mutable<Set<RecipeId>>, collector: Collector) => {
  if (hasKey(trackerData.recipes, id)) {
    recipes.add(id);
  } else if (hasKey(trackerData.items, id)) {
    addItemRecipeUnlock(id, recipes, collector);
  } else if (isKnownItemId(id)) {
    collector.untracked(id, ["almanacRecipes"]);
  } else {
    collector.report({ code: "unknown-id", id, path: "player.recipe_unlocks" }, ["almanacRecipes"]);
  }
};

const readRecipeUnlocks = (
  player: SectionReader,
  itemsAcquired: readonly string[] | undefined,
  collector: Collector,
) => {
  const almanacRecipes = new Set<RecipeId>();
  for (const id of player.stringList("recipe_unlocks", ["almanacRecipes"]) ?? []) {
    addRecipeUnlock(id, almanacRecipes, collector);
  }

  // Fixed scrolls can grant recipes absent from recipe_unlocks (notably the Engagement Ring).
  // Their pipeline mapping follows set_unlock tags; generic scrolls have a runtime target instead.
  const knownItemIds = (itemsAcquired ?? []).filter((id) => hasKey(trackerData.items, id));
  for (const id of knownItemIds) {
    for (const recipeId of trackerData.items[id].recipeUnlocks ?? []) {
      almanacRecipes.add(recipeId);
    }
  }
  return almanacRecipes;
};

const readAlmanacProgress = (player: SectionReader, collector: Collector) => {
  // ── Almanac: items_acquired only, as the game's almanac counts it ──
  // items_sold holds a zero for every item, and recipes_created can name items never acquired.
  const itemsAcquired = player.stringList("items_acquired", ["almanac", "almanacRecipes"]);
  const almanac = readAlmanac(itemsAcquired, collector);
  const almanacRecipes = readRecipeUnlocks(player, itemsAcquired, collector);
  return { almanac, almanacRecipes };
};

const readCosmetics = (player: SectionReader, collector: Collector) => {
  // ── Cosmetics ──
  // Starting cosmetics can be missing from cosmetic_unlocks, so every cosmetic with a default
  // source is credited, like default recipes. Defaults alone never make the field complete: an
  // absent or malformed list still leaves it `unknown`.
  const cosmetics = new Set<CosmeticId>([
    ...recordKeys(trackerData.cosmetics).filter((id) =>
      trackerData.cosmetics[id].sources.some((source) => source.type === "default"),
    ),
    ...(knownIdSet<CosmeticId>(
      player.stringList("cosmetic_unlocks", ["cosmetics"]),
      {
        field: "cosmetics",
        isTracked: (id) => hasKey(trackerData.cosmetics, id),
        path: "player.cosmetic_unlocks",
      },
      collector,
    ) ?? []),
  ]);
  return cosmetics;
};

const readPlayerUnlocks = (player: SectionReader, collector: Collector) => {
  // ── Pet cosmetic sets, pet skins, spells, & perks ──
  const petCosmetics = knownIdSet<PetCosmeticSetId>(
    player.stringList("pet_cosmetic_sets_unlocked", ["petCosmetics"]),
    {
      field: "petCosmetics",
      isTracked: (id) => hasKey(trackerData.pets.cosmetics, id),
      path: "player.pet_cosmetic_sets_unlocked",
    },
    collector,
  );
  const petSkins = knownIdSet<PetSkinId>(
    player.stringList("pet_skin_unlocks", ["petSkins"]),
    {
      field: "petSkins",
      isTracked: (id) => hasKey(trackerData.pets.skins, id),
      path: "player.pet_skin_unlocks",
    },
    collector,
  );
  const spells = knownIdSet<SpellId>(
    player.stringList("spells_learned", ["spells"]),
    {
      field: "spells",
      isTracked: (id) => hasKey(trackerData.mines.spells, id),
      path: "player.spells_learned",
    },
    collector,
  );
  const validPerks = new Set(trackedPerkIds(trackerData));
  const unlockedPerks = knownIdSet<PerkId>(
    player.stringList("perks", ["unlockedPerks"]),
    { field: "unlockedPerks", isTracked: (id) => hasMember(validPerks, id), path: "player.perks" },
    collector,
  );
  return { petCosmetics, petSkins, spells, unlockedPerks };
};

const readMuseum = (gamedata: SectionReader, collector: Collector) => {
  // ── Museum donations (from gamedata.json → museum_progress) ──
  const validMuseum = new Set(
    recordValues(trackerData.museum).flatMap(({ sets }) =>
      recordValues(sets).flatMap(({ items }) => items),
    ),
  );
  const museum = knownIdSet<ItemId>(
    gamedata.stringList("museum_progress", ["museum"]),
    {
      field: "museum",
      isTracked: (id) => hasMember(validMuseum, id),
      isUntracked: isKnownItemId,
      path: "gamedata.museum_progress",
    },
    collector,
  );
  return museum;
};

export { readAlmanacProgress, readCosmetics, readMuseum, readPlayerUnlocks };
