import { trackerData } from "#lib/data/index.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectQuests } from "#lib/engine/projections/quests.js";
import { factKey } from "#lib/engine/provenance.js";
import type { QuestRow } from "#lib/presentation/quest-sections.js";
import { buildQuestSections } from "#lib/presentation/quest-sections.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { QuestId, QuestType } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { SourceChecklistRow } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

/** What a quest needs: its own condition & its category's. */
const questVisibility = (questType: QuestType, row: QuestRow): undefined | VisibilityCondition => {
  const visibility = row.kind === "quest" ? row.visibility : undefined;
  const categoryVisibility = trackerData.categoryVisibility[questType];
  return categoryVisibility && visibility
    ? { conditions: [categoryVisibility, visibility], type: "and" }
    : (visibility ?? categoryVisibility);
};

const completeQuest = (questId: QuestId): (() => void) => {
  const completion = userState.completeQuestWithRecipes(questId);
  return () => {
    if (completion) {
      userState.undoQuestWithRecipes(questId, completion);
    }
  };
};

const questRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] => {
  const availability = new Map(projectQuests(ctx).rows.map((row) => [row.id, row.doableAnywhere]));
  const toRow = (questType: QuestType, row: QuestRow): SourceChecklistRow[] => {
    const questId = row.kind === "craving" ? row.questId : row.id;
    if (questId === undefined) {
      return [];
    }
    const questState = ctx.progress.questStates[questId] ?? "none";
    const completed = questState === "completed";
    return [
      checklistRow({
        category: "quests",
        completed,
        entity: {
          sources: row.kind === "quest" ? row.sources : [],
          visibility: questVisibility(questType, row),
        },
        extra: {
          fact: factKey("questStates", questId),
          locked: !completed && row.kind === "quest" && availability.get(row.id) === false,
          questState,
          subtitle: row.subtitle,
          toggle: () => completeQuest(questId),
        },
        id: row.id,
        name: row.displayName,
        reportCategory: "quest",
        toggle: () => {
          completeQuest(questId);
        },
      }),
    ];
  };
  return buildQuestSections(ctx.progress, locale).flatMap(({ questType, rows }) =>
    rows.flatMap((row) => toRow(questType, row)),
  );
};

export { questRows };
