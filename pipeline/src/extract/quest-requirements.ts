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

  const visit = (
    expression: RequirementExpression,
    location: SourceFieldLocation,
    questId: string | undefined,
    scenes: string[],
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
    const { predicate, value } = expression;
    if (!QUEST_PREDICATES.has(predicate)) {
      throw new Error(
        `Unrecognized quest requirement "${predicate}" at ${location.entityId}.${location.fieldPath} in ${location.sourcePath}`,
      );
    }
    const projected = projectRequirementExpressionToAvailability(expression, context, location);
    if (predicate === "reached_renown_level") {
      return { level: expectNumber(value, location), type: "renownLevel" };
    }
    // A setup scene can map to the very quest we're unlocking. Follow its own native gates,
    // rather than requiring that quest to already be available to start itself.
    if (predicate === "seen_cutscene") {
      const ids = typeof value === "string" ? [value] : expectStringArray(value, location);
      return combine(
        "all",
        ids.map((id) => {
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
            { predicate, value: id },
            context,
            location,
          );
        }),
      );
    }
    if (predicate === "acquired_item") {
      const ids = typeof value === "string" ? [value] : expectStringArray(value, location);
      return combine(
        "all",
        ids.map((itemId) => ({ itemId: toItemId(itemId), type: "itemAcquired" })),
      );
    }
    if (predicate === "completed_quest" && typeof value !== "string") {
      if (Array.isArray(value)) {
        return combine(
          "all",
          value.map((entry) => visit({ predicate, value: entry }, location, questId, scenes)),
        );
      }
      const record = expectRecord(value, location);
      const id = toQuestId(expectString(record.quest, location));
      return combine("all", [{ questId: id, state: "completed", type: "quest" }, projected]);
    }
    if (predicate === "reached_date" && typeof value === "object") {
      const record = expectRecord(value, location);
      const season = expectOneOf(
        SEASONS,
        record.season,
        `${location.sourcePath} reached_date.season`,
      );
      return combine("all", [
        record.exact === true
          ? { seasons: [season], type: "season" }
          : { season, type: "reachedSeason" },
        projected,
      ]);
    }
    return projected;
  };

  const addStart = (id: string, raw: unknown, location: SourceFieldLocation): void => {
    const entries = starts.get(id) ?? [];
    entries.push(project(raw, location, id));
    starts.set(id, entries);
  };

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
