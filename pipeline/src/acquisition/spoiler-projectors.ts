import type { VisibilityCondition } from "#lib/types/visibility.js";
import { lookup } from "#lib/utils/record.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import { expectNumber, expectRecord } from "../data-shapes.js";
import { ALWAYS_VISIBLE, visibilityOf } from "../enrich/visibility-condition.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-entry.js";
import { toQuestId, toSkillId, toVillagerId } from "../ids.js";
import type { RequirementExpression } from "../parse/requirements.js";

const NON_SPOILER_PREDICATES = new Set([
  "acquired_item",
  "has_upper_floor",
  "is_day_type",
  "is_season",
  "reached_date",
]);

const projectMetVillagers = (value: unknown): VisibilityCondition => {
  if (typeof value === "string") {
    return { type: "villagerKnown", villagerId: toVillagerId(value) };
  }
  if (Array.isArray(value)) {
    const conditions = value.map((villager) => ({
      type: "villagerKnown" as const,
      villagerId: toVillagerId(villager),
    }));
    return visibilityOf("and", conditions);
  }
  return ALWAYS_VISIBLE;
};

const projectSkillSpoilers = (
  value: unknown,
  sourceLocation: SourceFieldLocation,
): VisibilityCondition => {
  const entries = levelEntries(value, "reached_skill_level", sourceLocation);
  if (entries.length === 1) {
    const [[skillId, level]] = entries;
    return { level, skillId: toSkillId(skillId), type: "skillLevel" };
  }
  const conditions = entries.map(([skillId, level]) => ({
    level,
    skillId: toSkillId(skillId),
    type: "skillLevel" as const,
  }));
  return visibilityOf("and", conditions);
};

const projectHeartSpoilers = (
  value: unknown,
  sourceLocation: SourceFieldLocation,
): VisibilityCondition => {
  const entries = levelEntries(value, "reached_heart_level", sourceLocation);
  if (entries.length === 1) {
    const [[villagerId, level]] = entries;
    return { level, type: "heartLevel", villagerId: toVillagerId(villagerId) };
  }
  const conditions = entries.map(([villagerId, level]) => ({
    level,
    type: "heartLevel" as const,
    villagerId: toVillagerId(villagerId),
  }));
  return visibilityOf("and", conditions);
};

const projectCutsceneSpoiler = (
  value: string,
  cutsceneMap: CutsceneQuestMap,
): VisibilityCondition => {
  const entry = lookup(cutsceneMap, value);
  if (!entry) {
    return ALWAYS_VISIBLE;
  }
  return entry.phase === "completed"
    ? { questId: entry.questId, type: "questCompleted" }
    : { questId: entry.questId, type: "questAvailable" };
};

const SPOILER_PROJECTORS = new Map<
  string,
  (
    value: unknown,
    cutsceneMap: CutsceneQuestMap,
    sourceLocation: SourceFieldLocation,
  ) => VisibilityCondition
>([
  [
    "seen_cutscene",
    (value, cutsceneMap) =>
      typeof value === "string" ? projectCutsceneSpoiler(value, cutsceneMap) : ALWAYS_VISIBLE,
  ],
  [
    "completed_quest",
    (value) =>
      typeof value === "string"
        ? { questId: toQuestId(value), type: "questCompleted" }
        : ALWAYS_VISIBLE,
  ],
  ["met_villager", (value) => projectMetVillagers(value)],
  [
    "reached_skill_level",
    (value, _cutsceneMap, sourceLocation) =>
      value !== null && value !== undefined
        ? projectSkillSpoilers(value, sourceLocation)
        : ALWAYS_VISIBLE,
  ],
  [
    "reached_mines_level",
    (value) => (typeof value === "number" ? { floor: value, type: "mineFloor" } : ALWAYS_VISIBLE),
  ],
  [
    "reached_heart_level",
    (value, _cutsceneMap, sourceLocation) =>
      value !== null && value !== undefined
        ? projectHeartSpoilers(value, sourceLocation)
        : ALWAYS_VISIBLE,
  ],
]);

const projectSpoilerPredicate = (
  expression: Extract<RequirementExpression, { predicate: string }>,
  cutsceneMap: CutsceneQuestMap,
  sourceLocation: SourceFieldLocation,
): VisibilityCondition => {
  const { predicate, value } = expression;
  if (NON_SPOILER_PREDICATES.has(predicate)) {
    return ALWAYS_VISIBLE;
  }
  // Unknown predicates are always visible for forward compatibility.
  return SPOILER_PROJECTORS.get(predicate)?.(value, cutsceneMap, sourceLocation) ?? ALWAYS_VISIBLE;
};

/**
 * Each skill or villager with the level it needs. Anything but a table of numbers throws, because
 * ignoring it would show the player a spoiler.
 */
const levelEntries = (
  value: unknown,
  predicate: string,
  sourceLocation: SourceFieldLocation,
): [string, number][] => {
  const fieldPath = `${sourceLocation.fieldPath}.${predicate}`;
  const levels = expectRecord(value, { ...sourceLocation, fieldPath });
  return Object.entries(levels).map(([id, level]) => [
    id,
    expectNumber(level, { ...sourceLocation, fieldPath: `${fieldPath}.${id}` }),
  ]);
};

export { projectSpoilerPredicate };
