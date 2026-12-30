import type { Stateful } from "#lib/utils/mutable.js";

import { childTables, optionalField, tableAt, tablesIn } from "../../data-shapes.js";
import { toCosmeticId, toDateId, toItemId, toVillagerId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const TEN_HEART_SUFFIX = "_ten_hearts";

const collectRelationshipRewards = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  collectProposalSources(fiddle, accumulator);
  collectDateSources(fiddle, accumulator);
  collectEngagementSources(fiddle, accumulator);
  collectWeddingCosmeticSources(fiddle, cosmeticAccumulator);
};

const collectDateSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const dates = tableAt(fiddle, "dates");
  if (!dates) {
    return;
  }

  const realDates = childTables(dates).filter(([dateId]) => dateId !== "default");
  for (const [dateId, dateData] of realDates) {
    const photoItem = optionalField(dateData, "photo_item", toItemId);
    if (photoItem !== undefined && photoItem !== "<n/a>") {
      accumulator.add(photoItem, {
        dateId: toDateId(dateId),
        type: "date",
      });
    }
  }
};

const collectSceneGiftSources = (
  scene: ReturnType<typeof tableAt>,
  type: "engagement" | "wedding",
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  if (scene) {
    const givenItems = Array.isArray(scene.given_items) ? scene.given_items : [];
    for (const entry of tablesIn(givenItems)) {
      const itemId = optionalField(entry, "item_id", toItemId);
      if (itemId !== undefined) {
        accumulator.add(itemId, { type });
      }
    }
  }
};

const collectEngagementSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const cutscenes = tableAt(fiddle, "cutscenes");
  if (!cutscenes) {
    return;
  }

  collectSceneGiftSources(tableAt(cutscenes, "engagement_tutorial"), "engagement", accumulator);
  collectSceneGiftSources(tableAt(cutscenes, "wedding"), "wedding", accumulator);
};

const addProposalSceneGifts = (
  sceneId: string,
  scene: Readonly<Record<string, unknown>>,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const villagerId = toVillagerId(sceneId.slice(0, -TEN_HEART_SUFFIX.length));
  const givenItems = Array.isArray(scene.given_items) ? scene.given_items : [];

  for (const entry of tablesIn(givenItems)) {
    const itemId = optionalField(entry, "item_id", toItemId);
    if (itemId !== undefined) {
      accumulator.add(itemId, {
        type: "proposal",
        villagerId,
      });
    }
  }
};

const collectProposalSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const cutscenes = tableAt(fiddle, "cutscenes");
  if (!cutscenes) {
    return;
  }

  const tenHeartScenes = childTables(cutscenes).filter(([sceneId]) =>
    sceneId.endsWith(TEN_HEART_SUFFIX),
  );
  for (const [sceneId, scene] of tenHeartScenes) {
    addProposalSceneGifts(sceneId, scene, accumulator);
  }
};

const collectWeddingCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator?: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  if (!cosmeticAccumulator) {
    return;
  }

  const misc = tableAt(fiddle, "misc");
  const weddingAssets = misc?.wedding_assets;
  if (!Array.isArray(weddingAssets)) {
    return;
  }

  for (const cosmeticId of weddingAssets) {
    if (typeof cosmeticId === "string") {
      cosmeticAccumulator.add(toCosmeticId(cosmeticId), { type: "wedding" });
    }
  }
};

export { collectRelationshipRewards };
