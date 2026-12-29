import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { AvailabilityCondition, TrackerData } from "#lib/types/tracker-data.js";
import { isNonEmptyArray, lookup } from "#lib/utils/record.js";

import { projectRequirementExpressionToAvailability } from "../acquisition/requirement-projector.js";
import {
  expectNumber,
  expectOneOf,
  expectRecord,
  expectString,
  expectStringArray,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import type { SourceFieldLocation } from "../data-shapes.js";
import { QUEST_TYPE_BY_GROUP, TRACKED_QUEST_GROUPS, forEachQuest } from "../extractor-helpers.js";
import { toItemId, toQuestId } from "../ids.js";
import { getCutsceneRecords, sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { createRequirementContext, parseRequirements } from "../parse/requirements.js";
import type { RequirementExpression } from "../parse/requirements.js";
import type { CutsceneQuestMap } from "./cutscene-quest-map.js";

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

type QuestStartCollector = (id: string, raw: unknown, location: SourceFieldLocation) => void;

const collectBoardStarts = (fiddle: ParsedGameData, addStart: QuestStartCollector): void => {
  const groups = tableAt(fiddle, "quests");
  const boardRequests = Object.entries(groups?.request_board ?? {}).filter(
    ([id]) => id !== "default",
  );
  for (const [id, raw] of boardRequests) {
    const location = {
      entityId: id,
      fieldPath: "requirements",
      sourcePath: sourceFileFor(fiddle, "quests.request_board"),
    };
    addStart(id, expectRecord(raw, location).requirements, location);
  }
};

const collectLetterAndCutsceneStarts = (
  fiddle: ParsedGameData,
  cutscenes: ReturnType<typeof getCutsceneRecords>,
  addStart: QuestStartCollector,
): void => {
  for (const [root, records] of [
    ["letters", tableAt(fiddle, "letters")],
    ["cutscenes", cutscenes],
  ] as const) {
    const addEntryStarts = (id: string, raw: Record<string, unknown>): void => {
      const location = {
        entityId: id,
        fieldPath: "requirements",
        sourcePath: sourceFileFor(fiddle, root),
      };
      const entry = expectRecord(raw, location);
      if (entry.quest_to_start === undefined) {
        return;
      }
      const ids =
        typeof entry.quest_to_start === "string"
          ? [entry.quest_to_start]
          : expectStringArray(entry.quest_to_start, location);
      for (const questId of ids) {
        addStart(questId, entry.requirements, location);
      }
    };
    for (const [id, raw] of tableEntries(records)) {
      addEntryStarts(id, raw);
    }
  }
};

const applyQuestStartRoutes = (
  fiddle: ParsedGameData,
  quests: TrackerData["quests"],
  starts: Map<string, AvailabilityCondition[]>,
): void => {
  forEachQuest(fiddle, TRACKED_QUEST_GROUPS, (group, id) => {
    const quest = lookup(quests[QUEST_TYPE_BY_GROUP[group]], toQuestId(id));
    if (!quest) {
      throw new Error(`Quest ${id} is absent from extracted ${group}`);
    }
    const routes = starts.get(id);
    if (!routes) {
      return;
    }
    // An unconstrained start is the schema default, so it's omitted rather than stored.
    const start = combine("any", routes);
    if (start.type !== "always") {
      quest.startCondition = start;
    }
  });
};

type QuestPredicate = Extract<RequirementExpression, { predicate: string }>;
interface QuestProjectionPath {
  questId: string | undefined;
  scenes: string[];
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

const specializeQuestPredicate = (
  { predicate, value }: QuestPredicate,
  location: SourceFieldLocation,
  projected: AvailabilityCondition,
  {
    projectSeen,
    projectCompleted,
  }: {
    projectCompleted: (value: unknown) => AvailabilityCondition;
    projectSeen: (value: unknown) => AvailabilityCondition;
  },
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
  questId: string | undefined,
  scenes: string[],
) => AvailabilityCondition;

type ProjectQuestRequirement = (
  raw: unknown,
  location: SourceFieldLocation,
  questId: string | undefined,
  scenes?: string[],
) => AvailabilityCondition;

interface CutsceneProjectionContext {
  context: ReturnType<typeof createRequirementContext>;
  cutsceneMap: CutsceneQuestMap;
  cutscenes: ReturnType<typeof getCutsceneRecords>;
  fiddle: ParsedGameData;
  project: ProjectQuestRequirement;
}

const projectSeenCutscene = (
  value: unknown,
  {
    location,
    path: { questId, scenes },
  }: { location: SourceFieldLocation; path: QuestProjectionPath },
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
          questId,
          [...scenes, id],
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
    path: { questId, scenes },
    projected,
    visit,
  }: { path: QuestProjectionPath; projected: AvailabilityCondition; visit: VisitQuestRequirement },
): AvailabilityCondition => {
  if (Array.isArray(value)) {
    return combine(
      "all",
      value.map((entry) =>
        visit({ predicate: "completed_quest", value: entry }, location, questId, scenes),
      ),
    );
  }
  const record = expectRecord(value, location);
  const id = toQuestId(expectString(record.quest, location));
  return combine("all", [{ questId: id, state: "completed", type: "quest" }, projected]);
};

const visitQuestRequirement = (
  expression: RequirementExpression,
  { location, questId, scenes }: { location: SourceFieldLocation } & QuestProjectionPath,
  {
    projectPredicate,
    visit,
  }: {
    projectPredicate: (
      expression: QuestPredicate,
      location: SourceFieldLocation,
      path: QuestProjectionPath,
    ) => AvailabilityCondition;
    visit: VisitQuestRequirement;
  },
): AvailabilityCondition => {
  if ("all" in expression) {
    return combine(
      "all",
      expression.all.map((child) => visit(child, location, questId, scenes)),
    );
  }
  if ("any" in expression) {
    return combine(
      "any",
      expression.any.map((child) => visit(child, location, questId, scenes)),
    );
  }
  if ("not" in expression) {
    return { condition: visit(expression.not, location, questId, scenes), type: "not" };
  }
  return projectPredicate(expression, location, { questId, scenes });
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
  }: { cutsceneMap: CutsceneQuestMap; cutscenes: ReturnType<typeof getCutsceneRecords> },
  context: ReturnType<typeof createRequirementContext>,
) => {
  const project = (
    raw: unknown,
    location: SourceFieldLocation,
    questId: string | undefined,
    scenes: string[] = [],
  ): AvailabilityCondition => {
    const expression = parseRequirements(
      raw,
      context.namedRequirements,
      context.primitivePredicates,
      location,
    );
    return visit(expression, location, questId, scenes);
  };

  const projectPredicate = (
    expression: QuestPredicate,
    location: SourceFieldLocation,
    path: QuestProjectionPath,
  ): AvailabilityCondition => {
    requireQuestPredicate(expression.predicate, location);
    const projected = projectRequirementExpressionToAvailability(expression, context, location);

    return specializeQuestPredicate(expression, location, projected, {
      projectCompleted: (value) =>
        projectCompletedQuests(value, location, { path, projected, visit }),
      projectSeen: (value) =>
        projectSeenCutscene(
          value,
          { location, path },
          { context, cutsceneMap, cutscenes, fiddle, project },
        ),
    });
  };

  const visit: VisitQuestRequirement = (expression, location, questId, scenes) =>
    visitQuestRequirement(expression, { location, questId, scenes }, { projectPredicate, visit });

  return project;
};

/**
 * RequestBoard.gml, Inbox.gml and Mist.gml gate quest activation outside the quest's stage
 * list. Several letters/scenes can start the same quest: those are alternatives, never siblings
 * of an AND. Stage requirements describe finishing a quest, so they aren't extracted here.
 */
const assignQuestRequirements = (
  fiddle: ParsedGameData,
  quests: TrackerData["quests"],
  cutsceneMap: CutsceneQuestMap,
): void => {
  const context = createRequirementContext(tableAt(fiddle, "requirements"), cutsceneMap);
  const cutscenes = getCutsceneRecords(fiddle);
  const starts = new Map<string, AvailabilityCondition[]>();

  const project = createQuestStartProjector(fiddle, { cutsceneMap, cutscenes }, context);

  const addStart = (id: string, raw: unknown, location: SourceFieldLocation): void => {
    const entries = starts.get(id) ?? [];
    entries.push(project(raw, location, id));
    starts.set(id, entries);
  };

  collectBoardStarts(fiddle, addStart);
  collectLetterAndCutsceneStarts(fiddle, cutscenes, addStart);

  applyQuestStartRoutes(fiddle, quests, starts);
};

const combine = (type: "all" | "any", all: AvailabilityCondition[]): AvailabilityCondition => {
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

export { assignQuestRequirements };
