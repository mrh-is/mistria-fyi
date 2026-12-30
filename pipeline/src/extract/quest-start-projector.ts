import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition } from "#lib/types/tracker-data.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import { isNonEmptyArray, lookup } from "#lib/utils/record.js";

import { projectRequirementExpressionToAvailability } from "../acquisition/requirement-projector.js";
import type { SourceFieldLocation } from "../data-shapes.js";
import {
  expectNumber,
  expectOneOf,
  expectRecord,
  expectString,
  expectStringArray,
} from "../data-shapes.js";
import { toItemId, toQuestId } from "../ids.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData, getCutsceneRecords } from "../parse/parse-fiddle.js";
import type { RequirementExpression, createRequirementContext } from "../parse/requirements.js";
import { parseRequirements } from "../parse/requirements.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";

// Reviewed native predicates that can gate a quest start. Untracked facts remain explicit
// gamePredicate leaves. A new predicate requires review even if requirements.toml declares it.
const QUEST_PREDICATES = new Set([
  "acquired_item",
  "completed_quest",
  "earned_gold",
  "has_any_animal",
  "has_barn",
  "has_coop",
  "has_perk",
  "has_upper_floor",
  "in_time_range",
  "is_dating_someone",
  "is_day_type",
  "is_season",
  "is_weather",
  "reached_date",
  "reached_heart_level",
  "reached_mines_level",
  "reached_renown_level",
  "reached_skill_level",
  "received_letter",
  "seen_cutscene",
  "unlocked_animal",
  "world_fact_is",
]);

type QuestPredicate = Extract<RequirementExpression, { predicate: string }>;

interface QuestProjectionPath {
  readonly questId: string | undefined;
  readonly scenes: readonly string[];
}

const projectAcquiredItems = (
  value: unknown,
  location: SourceFieldLocation,
): AvailabilityCondition => {
  const ids = typeof value === "string" ? [value] : expectStringArray(value, location);
  return combine(
    "all",
    ids.map((itemId) => ({ itemId: toItemId(itemId), type: "itemAcquired" })),
  );
};

const projectReachedDate = (
  value: unknown,
  location: SourceFieldLocation,
  projected: AvailabilityCondition,
): AvailabilityCondition => {
  const record = expectRecord(value, location);
  const season = expectOneOf(SEASONS, record.season, `${location.sourcePath} reached_date.season`);
  return combine("all", [
    record.exact === true
      ? { seasons: [season], type: "season" }
      : { season, type: "reachedSeason" },
    projected,
  ]);
};

interface QuestPredicateProjection {
  readonly projectCompleted: (value: unknown) => AvailabilityCondition;
  readonly projected: AvailabilityCondition;
  readonly projectSeen: (value: unknown) => AvailabilityCondition;
}

const specializeQuestPredicate = (
  { predicate, value }: QuestPredicate,
  location: SourceFieldLocation,
  { projectCompleted, projectSeen, projected }: QuestPredicateProjection,
): AvailabilityCondition => {
  if (predicate === "reached_renown_level") {
    return { level: expectNumber(value, location), type: "renownLevel" };
  }
  if (predicate === "seen_cutscene") {
    return projectSeen(value);
  }
  if (predicate === "acquired_item") {
    return projectAcquiredItems(value, location);
  }
  if (predicate === "completed_quest" && typeof value !== "string") {
    return projectCompleted(value);
  }
  return predicate === "reached_date" && typeof value === "object"
    ? projectReachedDate(value, location, projected)
    : projected;
};

type VisitQuestRequirement = (
  expression: RequirementExpression,
  location: SourceFieldLocation,
  path: QuestProjectionPath,
) => AvailabilityCondition;

interface QuestProjectionStart {
  readonly questId: string | undefined;
  readonly scenes?: readonly string[];
}

type ProjectQuestRequirement = (
  raw: unknown,
  location: SourceFieldLocation,
  start: QuestProjectionStart,
) => AvailabilityCondition;

interface CutsceneProjectionContext {
  readonly context: ReturnType<typeof createRequirementContext>;
  readonly cutsceneMap: CutsceneQuestMap;
  readonly cutscenes: ReturnType<typeof getCutsceneRecords>;
  readonly fiddle: ParsedGameData;
  readonly project: ProjectQuestRequirement;
}

const projectSeenCutscene = (
  value: unknown,
  {
    location,
    path: { questId, scenes },
  }: Readonly<{ location: SourceFieldLocation; path: QuestProjectionPath }>,
  { context, cutsceneMap, cutscenes, fiddle, project }: CutsceneProjectionContext,
): AvailabilityCondition => {
  const ids = typeof value === "string" ? [value] : expectStringArray(value, location);
  return combine(
    "all",
    ids.map((id) => {
      // A setup scene can map to the very quest we're unlocking. Follow its own native gates,
      // rather than requiring that quest to already be available to start itself.
      if (
        questId !== undefined &&
        lookup(cutsceneMap, id)?.questId === questId &&
        cutsceneMap[id].phase === "available" &&
        Object.hasOwn(cutscenes, id)
      ) {
        if (scenes.includes(id)) {
          throw new Error(`Cyclic quest setup cutscene ${id} in ${location.sourcePath}`);
        }
        return project(
          cutscenes[id].requirements,
          {
            entityId: id,
            fieldPath: "requirements",
            sourcePath: sourceFileFor(fiddle, "cutscenes"),
          },
          { questId, scenes: [...scenes, id] },
        );
      }
      return projectRequirementExpressionToAvailability(
        { predicate: "seen_cutscene", value: id },
        context,
        location,
      );
    }),
  );
};

const projectCompletedQuests = (
  value: unknown,
  location: SourceFieldLocation,
  {
    path,
    projected,
    visit,
  }: Readonly<{
    path: QuestProjectionPath;
    projected: AvailabilityCondition;
    visit: VisitQuestRequirement;
  }>,
): AvailabilityCondition => {
  if (Array.isArray(value)) {
    return combine(
      "all",
      value.map((entry) => visit({ predicate: "completed_quest", value: entry }, location, path)),
    );
  }
  const record = expectRecord(value, location);
  const id = toQuestId(expectString(record.quest, location));
  return combine("all", [{ questId: id, state: "completed", type: "quest" }, projected]);
};

interface QuestRequirementTraversal {
  readonly path: QuestProjectionPath;
  readonly projectPredicate: (
    expression: QuestPredicate,
    location: SourceFieldLocation,
    path: QuestProjectionPath,
  ) => AvailabilityCondition;
  readonly visit: VisitQuestRequirement;
}

const visitQuestRequirement = (
  expression: RequirementExpression,
  location: SourceFieldLocation,
  { path, projectPredicate, visit }: QuestRequirementTraversal,
): AvailabilityCondition => {
  if ("all" in expression) {
    return combine(
      "all",
      expression.all.map((child) => visit(child, location, path)),
    );
  }
  if ("any" in expression) {
    return combine(
      "any",
      expression.any.map((child) => visit(child, location, path)),
    );
  }
  if ("not" in expression) {
    return { condition: visit(expression.not, location, path), type: "not" };
  }
  return projectPredicate(expression, location, path);
};

const requireQuestPredicate = (predicate: string, location: SourceFieldLocation): void => {
  if (!QUEST_PREDICATES.has(predicate)) {
    throw new Error(
      `Unrecognized quest requirement "${predicate}" at ${location.entityId}.${location.fieldPath} in ${location.sourcePath}`,
    );
  }
};

const createQuestStartProjector = (
  fiddle: ParsedGameData,
  {
    cutsceneMap,
    cutscenes,
  }: Readonly<{ cutsceneMap: CutsceneQuestMap; cutscenes: ReturnType<typeof getCutsceneRecords> }>,
  context: ReturnType<typeof createRequirementContext>,
) => {
  const project = (
    raw: unknown,
    location: SourceFieldLocation,
    { questId, scenes = [] }: QuestProjectionStart,
  ): AvailabilityCondition => {
    const expression = parseRequirements(raw, context, location);
    return visit(expression, location, { questId, scenes });
  };

  const projectPredicate = (
    expression: QuestPredicate,
    location: SourceFieldLocation,
    path: QuestProjectionPath,
  ): AvailabilityCondition => {
    requireQuestPredicate(expression.predicate, location);
    const projected = projectRequirementExpressionToAvailability(expression, context, location);

    return specializeQuestPredicate(expression, location, {
      projectCompleted: (value) =>
        projectCompletedQuests(value, location, { path, projected, visit }),
      projectSeen: (value) =>
        projectSeenCutscene(
          value,
          { location, path },
          { context, cutsceneMap, cutscenes, fiddle, project },
        ),
      projected,
    });
  };

  const visit: VisitQuestRequirement = (expression, location, path) =>
    visitQuestRequirement(expression, location, { path, projectPredicate, visit });

  return project;
};

const combine = (
  type: "all" | "any",
  all: readonly AvailabilityCondition[],
): AvailabilityCondition => {
  // A "never" alternative can't make an "any" true, so it's dropped rather than stored.
  const conditions = type === "any" ? all.filter((condition) => !isNever(condition)) : all;
  if (!isNonEmptyArray(conditions)) {
    return type === "all" ? { type: "always" } : { condition: { type: "always" }, type: "not" };
  }
  return (
    simplifyAvailabilityCondition({
      conditions,
      type,
    }) ?? { type: "always" }
  );
};

const isNever = (condition: AvailabilityCondition): boolean =>
  condition.type === "not" && condition.condition.type === "always";

export { combine, createQuestStartProjector };
