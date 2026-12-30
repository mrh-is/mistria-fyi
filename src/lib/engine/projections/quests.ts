import { trackerData, trackerIndex } from "#lib/data/index.js";
import { isAvailabilityDoable } from "#lib/engine/availability.js";
import { PREGNANCY_QUEST_IDS, getCravingQuest } from "#lib/engine/craving-quest.js";
import type { CravingQuest } from "#lib/engine/craving-quest.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { isSpoilered } from "#lib/engine/projections/category-projection.js";
import type {
  CategoryProjection,
  CategoryProjectionOptions,
  ChecklistRow,
} from "#lib/engine/projections/category-projection.js";
import { countShelfRows, shelfFacts } from "#lib/engine/shelves.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import type { Source } from "#lib/types/acquisition.js";
import type { QuestId, QuestType } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

interface QuestRow extends ChecklistRow {
  readonly id: QuestId;
}

interface QuestsProjection extends CategoryProjection {
  /** The one row standing in for every pregnancy quest; it counts only while applicable. */
  readonly craving: CravingQuest;
  /** Every quest except pregnancy quests, which surface only through `craving`. */
  readonly rows: readonly QuestRow[];
}

const projectQuests = (
  ctx: ProgressContext,
  options: CategoryProjectionOptions = {},
): QuestsProjection => {
  const sections = recordEntries(trackerData.quests).map(([questType, quests]) => ({
    open: isConditionVisible(trackerData.categoryVisibility[questType], ctx.progressionState),
    rows: projectQuestType({ questType, quests }, ctx, options),
  }));
  const rows = sections.flatMap((section) => section.rows);
  const counted: ShelfRow[] = sections.flatMap((section) =>
    section.open || options.excludeSpoileredSections !== true ? section.rows : [],
  );
  const craving = getCravingQuest(ctx.progress);
  if (craving.applicable) {
    counted.push(cravingFacts(craving, ctx));
  }
  return { craving, rows, totals: countShelfRows(counted) };
};

const projectQuestType = (
  {
    questType,
    quests,
  }: Readonly<{ quests: (typeof trackerData.quests)[QuestType]; questType: QuestType }>,
  ctx: ProgressContext,
  options: CategoryProjectionOptions,
): QuestRow[] => {
  const typeOpen = isConditionVisible(
    trackerData.categoryVisibility[questType],
    ctx.progressionState,
  );
  const listedQuests = recordEntries(quests).filter(([id]) => !PREGNANCY_QUEST_IDS.has(id));
  return listedQuests.map(([id, quest]) =>
    projectQuest({ id, quest, questType, typeOpen }, ctx, options),
  );
};

const projectQuest = (
  {
    id,
    quest,
    questType,
    typeOpen,
  }: Readonly<{
    id: QuestId;
    quest: (typeof trackerData.quests)[QuestType][QuestId];
    questType: QuestType;
    typeOpen: boolean;
  }>,
  ctx: ProgressContext,
  options: CategoryProjectionOptions,
): QuestRow => {
  const completed = ctx.progress.questStates[id] === "completed";
  const row = { sources: questSources(questType, id), visibility: quest.visibility };
  const facts = shelfFacts(row, ctx, { completed, showsSource: options.showsSource });
  // Obtained quests have already passed their start gate, including seasonal board posting.
  const canStart =
    ctx.progress.questStates[id] === "obtained" ||
    isAvailabilityDoable(quest.startCondition, ctx, {
      acquiredItems: {
        get: (itemId) => {
          const canonical = trackerIndex.memberToCanonicalAlmanacId.get(itemId);
          return canonical === undefined ? undefined : ctx.progress.almanac.has(canonical);
        },
      },
    });
  return {
    ...facts,
    doable: facts.doable && typeOpen && canStart,
    doableAnywhere: facts.doableAnywhere && typeOpen && canStart,
    id,
    spoilered: isSpoilered(quest.visibility, options.progressionState),
  };
};

/** Before marriage the craving row stands in for a quest that doesn't exist yet, so it waits. */
const cravingFacts = (
  { completed, questId }: Pick<CravingQuest, "completed" | "questId">,
  ctx: ProgressContext,
): ShelfRow => {
  const facts = shelfFacts({ sources: [] }, ctx, { completed });
  return questId === undefined ? { ...facts, doable: false, doableAnywhere: false } : facts;
};

const questSources = (questType: QuestType, questId: QuestId): Source[] => {
  if (questType === "fetch") {
    const { itemId } = trackerData.quests.fetch[questId];
    return [...trackerData.items[itemId].sources];
  }
  if (questType === "cooking") {
    const quest = trackerData.quests.cooking[questId];
    const recipe = "recipeId" in quest ? trackerData.recipes[quest.recipeId] : undefined;
    if (recipe) {
      return [...recipe.sources];
    }
  }
  return [];
};

export { cravingFacts, projectQuests, questSources };
export type { QuestRow, QuestsProjection };
