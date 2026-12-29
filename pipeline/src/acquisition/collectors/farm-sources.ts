import type { Season } from "#lib/types/tracker-data.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isNonEmptyArray, isRecord } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import { childTables, optionalField, stringsIn, tableAt, tableEntries } from "../../data-shapes.js";
import { forEachItem } from "../../extractor-helpers.js";
import { toAnimalId, toItemId, toQuestId } from "../../ids.js";
import { ANIMAL_FEEDING_REWARDS } from "../../overrides/game-facts.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const collectAnimalProductSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const itemIds = new Set<string>();
  forEachItem(fiddle, (itemId, item) => {
    itemIds.add(itemId);
    if (
      Object.hasOwn(ANIMAL_FEEDING_REWARDS, itemId) &&
      Array.isArray(item.tags) &&
      item.tags.includes("animal_product")
    ) {
      accumulator.add(toItemId(itemId), { type: "animal_product" });
    }
  });

  const ranching = tableAt(fiddle, "ranching");
  const animals = tableAt(ranching, "animals");
  for (const [animalId, animal] of tableEntries(animals)) {
    const production = tableAt(animal, "production");
    for (const [group, products] of tableEntries(production)) {
      const addProduct = (field: string): void => {
        const itemId = products[field];
        if (itemId === undefined) {
          return;
        }
        if (typeof itemId !== "string" || !itemIds.has(itemId)) {
          throw new Error(
            `ranching.animals.${animalId}.production.${group}.${field} references unknown item ${JSON.stringify(itemId)}`,
          );
        }
        accumulator.add(toItemId(itemId), {
          animalId: toAnimalId(animalId),
          type: "animal_product",
        });
      };
      for (const field of ["normal_product", "golden_product"]) {
        addProduct(field);
      }
    }
  }
};

const requireCropPrototype = (
  item: Readonly<Record<string, unknown>>,
  itemId: string,
  cropPrototypes: ReturnType<typeof tableAt>,
) => {
  const cropObject = item.crop_object;
  if (typeof cropObject !== "string" || cropObject.length === 0) {
    throw new Error(`Seed "${itemId}" has a missing or invalid crop_object`);
  }
  const prototype = cropPrototypes?.[cropObject];
  if (!isRecord(prototype)) {
    throw new Error(`Seed "${itemId}" crop "${cropObject}" has a missing or invalid prototype`);
  }
  return { cropObject, prototype };
};

const collectCropSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const cropsAndForage = tableAt(fiddle, "items", "other", "crops_and_forage");
  if (!cropsAndForage) {
    return;
  }

  const cropPrototypes = tableAt(fiddle, "object_prototypes", "crop");

  const addCrop = (itemId: string, item: Readonly<Record<string, unknown>>): void => {
    const tags = stringsIn(item.tags);

    if (!tags.includes("seed") || typeof item.sapling === "string" || tags.includes("sapling")) {
      return;
    }
    const { cropObject, prototype } = requireCropPrototype(item, itemId, cropPrototypes);
    const seasons = parseCropSeasons(prototype.seasons, itemId, cropObject);
    accumulator.add(toItemId(cropObject), {
      ...(seasons ? { availability: { seasons, type: "season" as const } } : {}),
      seedItemId: toItemId(itemId),
      type: "crop",
    });
    // Plant.gml & Crops.gml restrict seasons only on the farm. The carpenter upgrade
    // rewards the first greenhouse blueprint (story_quests.toml); construction & seed
    // inventory are not tracked, so this records access to the route, like other sources.
    accumulator.add(toItemId(cropObject), {
      availability: {
        questId: toQuestId("upgrade_the_carpenters_shop"),
        state: "completed",
        type: "quest",
      },
      greenhouse: true,
      seedItemId: toItemId(itemId),
      type: "crop",
    });
  };
  const realItems = childTables(cropsAndForage).filter(([itemId]) => itemId !== "default");
  for (const [itemId, item] of realItems) {
    addCrop(itemId, item);
  }
};

const parseCropSeasons = (
  value: unknown,
  seedId: string,
  cropId: string,
): NonEmptyArray<Season> | undefined => {
  // `crop.toml`'s default -1 is a required-field sentinel, not all seasons.
  // Crops.gml passes explicit season names through wrap_in_array & deserialize_array_bool.
  const values = typeof value === "string" ? [value] : value;
  const seasons = stringsIn(values).filter((season) => hasMember(ALL_SEASONS, season));
  if (
    !Array.isArray(values) ||
    !isNonEmptyArray(seasons) ||
    seasons.length !== values.length ||
    new Set(seasons).size !== seasons.length
  ) {
    throw new Error(
      `Seed "${seedId}" crop "${cropId}" has missing or invalid seasons: ${JSON.stringify(value)}`,
    );
  }
  return seasons.length === SEASONS.length ? undefined : seasons;
};

const ALL_SEASONS = new Set<Season>(SEASONS);

const collectTreeSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const cropsAndForage = tableAt(fiddle, "items", "other", "crops_and_forage");
  if (!cropsAndForage) {
    return;
  }

  const realItems = childTables(cropsAndForage).filter(([itemId]) => itemId !== "default");
  for (const [itemId, item] of realItems) {
    const tags = stringsIn(item.tags);

    if (tags.includes("sapling")) {
      const treeProduct = optionalField(item, "tree_product", toItemId);
      if (treeProduct !== undefined) {
        accumulator.add(treeProduct, {
          saplingItemId: toItemId(itemId),
          type: "tree",
        });
      }
    }
  }
};

export { collectAnimalProductSources, collectCropSources, collectTreeSources };
