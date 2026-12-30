import type { AvailabilityCondition } from "#lib/types/tracker-data.js";
import { lookup } from "#lib/utils/record.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import { expectRecord, expectStringArray, tableAt, tableEntries } from "../data-shapes.js";
import type { EditableTrackerData } from "../enrich/editable-tracker-data.js";
import { QUEST_TYPE_BY_GROUP, TRACKED_QUEST_GROUPS, forEachQuest } from "../extractor-helpers.js";
import { toQuestId } from "../ids.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { getCutsceneRecords, sourceFileFor } from "../parse/parse-fiddle.js";
import { createRequirementContext } from "../parse/requirements.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";
import { combine, createQuestStartProjector } from "./quest-start-projector.js";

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
    const addEntryStarts = (id: string, raw: Readonly<Record<string, unknown>>): void => {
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
  quests: EditableTrackerData["quests"],
  starts: ReadonlyMap<string, readonly AvailabilityCondition[]>,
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

/**
 * RequestBoard.gml, Inbox.gml and Mist.gml gate quest activation outside the quest's stage
 * list. Several letters/scenes can start the same quest: those are alternatives, never siblings
 * of an AND. Stage requirements describe finishing a quest, so they aren't extracted here.
 */
const assignQuestRequirements = (
  fiddle: ParsedGameData,
  quests: EditableTrackerData["quests"],
  cutsceneMap: CutsceneQuestMap,
): void => {
  const context = createRequirementContext(tableAt(fiddle, "requirements"), cutsceneMap);
  const cutscenes = getCutsceneRecords(fiddle);
  const starts = new Map<string, AvailabilityCondition[]>();

  const project = createQuestStartProjector(fiddle, { cutsceneMap, cutscenes }, context);

  const addStart = (id: string, raw: unknown, location: SourceFieldLocation): void => {
    const entries = starts.get(id) ?? [];
    entries.push(project(raw, location, { questId: id }));
    starts.set(id, entries);
  };

  collectBoardStarts(fiddle, addStart);
  collectLetterAndCutsceneStarts(fiddle, cutscenes, addStart);

  applyQuestStartRoutes(fiddle, quests, starts);
};

export { assignQuestRequirements };
