import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

import { expectString, optionalString, stringsIn, tableAt, tablesIn } from "../../data-shapes.js";
import { forEachItem } from "../../extractor-helpers.js";
import { toCosmeticId, toItemId, toLocationId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import type { ExplorationTargets } from "./exploration-targets.js";
import { collectMineBiomeSources, collectPerfectOreSources } from "./mine-sources.js";
import { collectFishingChestSources, collectWishingWellSources } from "./treasure-sources.js";

const collectExplorationSources = (fiddle: ParsedGameData, targets: ExplorationTargets): void => {
  const { accumulator, cosmeticAccumulator } = targets;
  collectMineBiomeSources(fiddle, targets);
  collectPerfectOreSources(fiddle, accumulator);
  collectWishingWellSources(fiddle, targets);
  collectFishingChestSources(fiddle, targets);
  collectArtifactDigSources(fiddle, accumulator);
  collectArtifactReplicaSources(fiddle, accumulator);
  collectEquipmentCosmeticSources(fiddle, cosmeticAccumulator);
};

const collectArtifactDigSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const artifacts = tableAt(fiddle, "artifacts");
  if (!artifacts) {
    return;
  }

  const loot = tableAt(artifacts, "loot");
  if (!loot) {
    return;
  }

  const locations = tableAt(artifacts, "locations");

  for (const [itemId] of Object.entries(loot)) {
    const locationIds = locations
      ? Object.entries(locations)
          .filter(([, setName]) => {
            const setItems = getArtifactSetItems(
              fiddle,
              expectString(setName, { fieldPath: "artifacts.locations", sourcePath: "fiddle" }),
            );
            return setItems.includes(itemId);
          })
          .map(([locId]) => toLocationId(locId))
      : undefined;

    accumulator.add(toItemId(itemId), {
      ...(locationIds && isNonEmptyArray(locationIds) ? { locationIds } : {}),
      type: "artifact_dig",
    });
  }
};

const collectArtifactReplicaSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const replicaSet = tableAt(fiddle, "items", "furniture", "artifact_replica_set");
  if (!replicaSet) {
    return;
  }

  const replicaIds = Object.keys(replicaSet).filter((replicaId) => replicaId !== "default");
  for (const replicaId of replicaIds) {
    const originalId = replicaId.replace("artifact_replica_", "");
    accumulator.add(toItemId(replicaId), {
      originalItemId: toItemId(originalId),
      type: "artifact_replicator",
    });
  }
};

const collectEquipmentCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  forEachItem(fiddle, (itemId, item) => {
    const cosmeticToUnlock = optionalString(item, "cosmetic_to_unlock");
    if (hasText(cosmeticToUnlock)) {
      cosmeticAccumulator.add(toCosmeticId(cosmeticToUnlock), {
        itemId: toItemId(itemId),
        type: "equipment",
      });
    }
  });
};

const getArtifactSetItems = (fiddle: ParsedGameData, setName: string): string[] => {
  const wings = tableAt(fiddle, "museum_wings");
  if (!wings) {
    return [];
  }

  for (const wing of tablesIn(Object.values(wings))) {
    const set = tableAt(tableAt(wing, "sets"), setName);
    if (set && Array.isArray(set.items)) {
      return stringsIn(set.items);
    }
  }
  return [];
};

export { collectExplorationSources };
