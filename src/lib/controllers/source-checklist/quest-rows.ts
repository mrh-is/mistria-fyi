import { trackerData } from "#lib/data/index.js";
import { PREGNANCY_QUEST_IDS } from "#lib/engine/craving-quest.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectQuests, questSources } from "#lib/engine/projections/quests.js";
import { factKey } from "#lib/engine/provenance.js";
import type { QuestRow } from "#lib/presentation/quest-sections.js";
import { buildQuestSections } from "#lib/presentation/quest-sections.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { Source } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { QuestId, QuestType } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { recordEntries } from "#lib/utils/record.js";

import type { RowDescription, SourceChecklistDraft } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

interface ListedQuest {
  readonly description?: RowDescription;
  readonly id: QuestId;
  readonly questType: QuestType;
  readonly sources: readonly Source[];
  readonly visibility?: VisibilityCondition;
}

interface QuestRowOptions {
  /** Lists quests as the Quests page does: by their own sources, with the craving's placeholder. */
  readonly questCategory: boolean;
}

/** What a quest needs: its own condition & its category's. */
const combinedVisibility = ({
  questType,
  visibility,
}: ListedQuest): undefined | VisibilityCondition => {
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

const undescribed = (key: string) => (): never => {
  throw new Error(`No checklist description for ${key}`);
};

const createQuestRow = (
  ctx: ProgressContext,
  { questCategory }: QuestRowOptions,
): ((listed: ListedQuest) => SourceChecklistDraft) => {
  const availability = new Map(projectQuests(ctx).rows.map((row) => [row.id, row.doableAnywhere]));
  return (listed) => {
    const { description, id, questType, visibility } = listed;
    const questState = ctx.progress.questStates[id] ?? "none";
    const completed = questState === "completed";
    const quest = trackerData.quests[questType][id];
    const giver = "villager" in quest ? quest.villager : "none";
    return checklistRow({
      category: "quests",
      completed,
      describe: description ? () => description : undescribed(id),
      entity: {
        sources: questCategory ? listed.sources : quest.sources,
        visibility: combinedVisibility(listed),
      },
      extra: {
        fact: factKey("questStates", id),
        locked: !completed && availability.get(id) === false,
        questGiver: questCategory ? undefined : giver,
        questState,
        questType,
        questVisibility: visibility,
        toggle: () => completeQuest(id),
      },
      id,
      reportCategory: "quest",
      toggle: () => {
        completeQuest(id);
      },
    });
  };
};

/** The craving before a pregnancy: a covered row the player can't check off. */
const cravingPlaceholder = (
  id: string,
  questType: QuestType,
  description: RowDescription,
): SourceChecklistDraft =>
  checklistRow({
    category: "quests",
    completed: false,
    describe: () => description,
    entity: { sources: [] },
    extra: {
      disabled: true,
      locked: true,
      questType,
      reportCategory: "craving-quest",
      spoilered: true,
    },
    id,
    reportCategory: "quest",
    toggle: () => {
      // Nothing to record until a pregnancy picks the quest.
    },
  });

const questRows = (
  ctx: ProgressContext,
  locale: LocaleCode,
  options: QuestRowOptions,
): SourceChecklistDraft[] => {
  const toRow = createQuestRow(ctx, options);
  const toRows = (questType: QuestType, row: QuestRow): SourceChecklistDraft[] => {
    const description = { name: row.displayName, subtitle: row.subtitle };
    if (row.kind === "quest") {
      const { id, sources, visibility } = row;
      return [toRow({ description, id, questType, sources, visibility })];
    }
    if (row.questId !== undefined) {
      return [toRow({ description, id: row.questId, questType, sources: [] })];
    }
    return options.questCategory ? [cravingPlaceholder(row.id, questType, description)] : [];
  };
  return buildQuestSections(ctx.progress, locale).flatMap(({ questType, rows }) =>
    rows.flatMap((row) => toRows(questType, row)),
  );
};

/** The same quests with no names, for a caller that only counts them. */
const unnamedQuestRows = (ctx: ProgressContext): SourceChecklistDraft[] => {
  const toRow = createQuestRow(ctx, { questCategory: false });
  const rows = recordEntries(trackerData.quests).flatMap(([questType, quests]) =>
    recordEntries(quests)
      .filter(([id]) => !PREGNANCY_QUEST_IDS.has(id))
      .map(([id, { visibility }]) =>
        toRow({ id, questType, sources: questSources(questType, id), visibility }),
      ),
  );
  const { craving } = projectQuests(ctx);
  return craving.applicable && craving.questId !== undefined
    ? [...rows, toRow({ id: craving.questId, questType: "heart", sources: [] })]
    : rows;
};

export { questRows, unnamedQuestRows };
