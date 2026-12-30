import type { Source } from "#lib/types/acquisition.js";
import { withoutDefiniteArticle } from "#lib/utils/en-grammar.js";
import { requireEntry } from "#lib/utils/format.js";

import type { SegmentLookups, Segments, SourceSegment } from "./segments.js";
import { fillMessage } from "./segments.js";

const buildCookingChallengeSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const recipeName =
    source.challengeRecipeId === undefined
      ? requireEntry(lookups.questNames, source.questId, "questNames")
      : requireEntry(lookups.recipeNames, source.challengeRecipeId, "recipeNames");
  const questVis = source.visibility;
  const categoryVis = lookups.categoryVisibility.cooking;

  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [recipeName] }
      : recipeName;

  const inner = fillMessage((slot) => `Complete the ${slot(nameSegment)} cooking challenge`);

  if (!categoryVis || categoryVis.type === "always") {
    return inner;
  }
  return [{ condition: categoryVis, unspoilered: inner }];
};

const buildCrownQuestSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const subject = crownRequestSubject(questName);
  const questVis = source.visibility;
  const categoryVis = lookups.categoryVisibility.crown;

  const subjectSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [subject] }
      : subject;

  const inner = fillMessage((slot) => `Complete the Crown Request for ${slot(subjectSegment)}`);

  if (!categoryVis || categoryVis.type === "always") {
    return inner;
  }
  return [{ condition: categoryVis, unspoilered: inner }];
};

const buildFetchQuestSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const villagerId = lookups.questVillagerIds[source.questId];
  const villagerName =
    villagerId === undefined
      ? "???"
      : requireEntry(lookups.villagerNames, villagerId, "villagerNames");
  const villagerVis = villagerId === undefined ? undefined : lookups.villagerVisibility[villagerId];
  const questVis = source.visibility;

  const villagerSegment: SourceSegment =
    villagerVis && villagerVis.type !== "always"
      ? { condition: villagerVis, unspoilered: [villagerName] }
      : villagerName;

  const itemId = source.requestedItemId;
  const itemName =
    itemId === undefined ? "???" : requireEntry(lookups.itemNames, itemId, "itemNames");
  const itemSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [itemName] }
      : itemName;

  return fillMessage(
    (slot) => `Complete ${slot(villagerSegment)}’s request for ${slot(itemSegment)}`,
  );
};

const buildHeartQuestSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;

  const villagerId = lookups.questVillagerIds[source.questId];
  const villagerName =
    villagerId === undefined
      ? "???"
      : requireEntry(lookups.villagerNames, villagerId, "villagerNames");
  const villagerVis = villagerId === undefined ? undefined : lookups.villagerVisibility[villagerId];

  const villagerSegment: SourceSegment =
    villagerVis && villagerVis.type !== "always"
      ? { condition: villagerVis, unspoilered: [villagerName] }
      : villagerName;
  const questSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [questName] }
      : questName;

  return fillMessage((slot) => `Complete ${slot(villagerSegment)}’s ${slot(questSegment)} quest`);
};

const buildMissionQuestSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;
  const categoryVis = lookups.categoryVisibility.mission;

  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [questName] }
      : questName;

  const inner = fillMessage((slot) => `Complete the ${slot(nameSegment)} mission`);

  if (!categoryVis || categoryVis.type === "always") {
    return inner;
  }
  return [{ condition: categoryVis, unspoilered: inner }];
};

const buildQuestSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const questType = source.questType ?? lookups.questTypes[source.questId];
  if (!questType) {
    throw new Error(`Unknown quest type for ${source.questId}`);
  }

  switch (questType) {
    case "cooking": {
      return buildCookingChallengeSegments(source, lookups);
    }
    case "crown": {
      return buildCrownQuestSegments(source, lookups);
    }
    case "fetch": {
      return buildFetchQuestSegments(source, lookups);
    }
    case "heart": {
      return buildHeartQuestSegments(source, lookups);
    }
    case "mission": {
      return buildMissionQuestSegments(source, lookups);
    }
    case "story": {
      return buildStoryQuestSegments(source, lookups);
    }
  }
};

const buildStoryQuestSegments = (
  source: Readonly<{ type: "quest" }> & Source,
  lookups: SegmentLookups,
): Segments => {
  const questName = requireEntry(lookups.questNames, source.questId, "questNames");
  const questVis = source.visibility;

  // The English message supplies "the", so drop the name's own to avoid "the The".
  const displayName = withoutDefiniteArticle(questName, lookups.locale);
  const nameSegment: SourceSegment =
    questVis && questVis.type !== "always"
      ? { condition: questVis, unspoilered: [displayName] }
      : displayName;

  return fillMessage((slot) => `Complete the ${slot(nameSegment)} quest`);
};

/**
 * The subject of a crown request's name, without the "Crown Request:" prefix every locale gives
 * it. Locales separate the prefix with a colon (`:` or `：`) or, in Japanese, a line break.
 */
const crownRequestSubject = (questName: string): string => {
  const subject = questName.replace(/^[^:：\n]*[:：\n]\s*/u, "");
  if (subject !== questName) {
    return subject;
  }
  return questName.replace(/^Crown Request\s*/u, "");
};

export { buildQuestSegments };
