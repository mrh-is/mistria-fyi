import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import { PREGNANCY_QUEST_IDS, getCravingQuest } from "#lib/engine/craving-quest.js";
import { questSources } from "#lib/engine/projections/quests.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { Source } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { QuestId, QuestType, VillagerId } from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { displayQuestName } from "#lib/utils/en-grammar.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordEntries } from "#lib/utils/record.js";

/** The quests page's section order. */
const QUEST_TYPE_ORDER: readonly QuestType[] = [
  "story",
  "heart",
  "fetch",
  "crown",
  "mission",
  "cooking",
];

/** The synthetic craving row's key before marriage, when no pregnancy quest backs it. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a row key that no quest uses, typed as the quest IDs it sits beside
const CRAVING_PLACEHOLDER_ID = "craving_synthetic" as QuestId;

/** One quest from tracker data. Its state comes from the store at render time. */
interface QuestEntryRow {
  displayName: string;
  id: QuestId;
  kind: "quest";
  sources: Source[];
  subtitle?: string;
  visibility?: VisibilityCondition;
}

/** The craving quest, standing in for the spouse's pregnancy quest. */
interface CravingQuestRow {
  completed: boolean;
  displayName: string;
  /** The row's key: the spouse's pregnancy quest, or `CRAVING_PLACEHOLDER_ID` before marriage. */
  id: QuestId;
  kind: "craving";
  /** The pregnancy quest the row toggles; absent before marriage, when the row is inert. */
  questId?: QuestId;
  subtitle?: string;
  villagerId?: VillagerId;
}

type QuestRow = CravingQuestRow | QuestEntryRow;

interface QuestSection {
  questType: QuestType;
  rows: QuestRow[];
}

/** Sort keys that the section comparator reads but that the rendered rows don't need. */
interface SortableRow {
  heartLevel?: number;
  row: QuestRow;
  villager?: VillagerId;
}

/**
 * Every quest section in display order, rows sorted and labeled. Pregnancy quests never appear on
 * their own; the craving row stands in for them at the end of the heart section, and it drops out
 * when it doesn't apply. Sections with no rows are omitted.
 */
const buildQuestSections = (
  completed: DeepReadonly<ProgressState>,
  locale: LocaleCode,
): QuestSection[] => {
  const sections: QuestSection[] = [];
  const addSection = (questType: QuestType): void => {
    const sortable = recordEntries(trackerData.quests[questType])
      .filter(([id]) => !PREGNANCY_QUEST_IDS.has(id))
      .map(([id]) => questRow(questType, id, locale));
    if (questType === "heart") {
      const craving = inLocale(locale, () => cravingRow(completed, locale));
      if (craving) {
        sortable.push(craving);
      }
    }
    if (sortable.length === 0) {
      return;
    }

    sortable.sort(comparator(questType, locale));
    const duplicateNames = findDuplicateNames(sortable.map(({ row }) => row.displayName));
    for (const { row, villager } of sortable) {
      if (row.kind === "quest") {
        row.subtitle = inLocale(locale, () =>
          questSubtitle(row, villager, questType, duplicateNames, locale),
        );
      }
    }
    sections.push({ questType, rows: sortable.map(({ row }) => row) });
  };
  for (const questType of QUEST_TYPE_ORDER) {
    addSection(questType);
  }
  return sections;
};

const comparator = (
  questType: QuestType,
  locale: LocaleCode,
): ((left: SortableRow, right: SortableRow) => number) => {
  const chainOrder = trackerData.questOrder[questType];
  const collator = nameCollator(locale);
  const villagerName = (villager?: VillagerId): string =>
    villager === undefined ? "" : getName("villagers", villager, locale);

  return (left, right) => {
    if (chainOrder) {
      const leftIndex = chainOrder.indexOf(left.row.id);
      const rightIndex = chainOrder.indexOf(right.row.id);
      if (leftIndex !== -1 && rightIndex !== -1) {
        return leftIndex - rightIndex;
      }
      if (leftIndex !== -1) {
        return -1;
      }
      if (rightIndex !== -1) {
        return 1;
      }
    }
    if (questType === "heart") {
      const isLeftCraving = left.row.kind === "craving";
      if (isLeftCraving !== (right.row.kind === "craving")) {
        return isLeftCraving ? 1 : -1;
      }
      const villagerCmp = collator.compare(
        villagerName(left.villager),
        villagerName(right.villager),
      );
      if (villagerCmp !== 0) {
        return villagerCmp;
      }
      return (left.heartLevel ?? 0) - (right.heartLevel ?? 0);
    }
    const nameCmp = collator.compare(left.row.displayName, right.row.displayName);
    if (nameCmp !== 0 || questType !== "fetch") {
      return nameCmp;
    }
    return collator.compare(villagerName(left.villager), villagerName(right.villager));
  };
};

const cravingRow = (
  completed: DeepReadonly<ProgressState>,
  locale: LocaleCode,
): SortableRow | undefined => {
  const craving = getCravingQuest(completed);
  if (!craving.applicable) {
    return undefined;
  }
  return {
    heartLevel: 99,
    row: {
      completed: craving.completed,
      displayName: "A Craving",
      id: craving.questId ?? CRAVING_PLACEHOLDER_ID,
      kind: "craving",
      questId: craving.questId,
      subtitle:
        craving.questId !== undefined && craving.villagerId !== undefined
          ? getName("villagers", craving.villagerId, locale)
          : undefined,
      villagerId: craving.villagerId,
    },
    villager: craving.villagerId,
  };
};

const findDuplicateNames = (names: string[]): Set<string> => {
  const counts = new Map<string, number>();
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
};

const questRow = (questType: QuestType, id: QuestId, locale: LocaleCode): SortableRow => {
  const base = {
    id,
    kind: "quest" as const,
    sources: questSources(questType, id),
    visibility: trackerData.quests[questType][id].visibility,
  };
  if (questType === "fetch") {
    const quest = trackerData.quests.fetch[id];
    return {
      row: { ...base, displayName: getName("items", quest.itemId, locale) },
      villager: quest.villager,
    };
  }
  const displayName = displayQuestName(getName("quests", id, locale), questType, locale);
  if (questType === "heart") {
    const quest = trackerData.quests.heart[id];
    return {
      heartLevel: quest.heartLevel,
      row: { ...base, displayName },
      villager: quest.villager,
    };
  }
  return { row: { ...base, displayName } };
};

/**
 * Fetch & heart quests name their Villager; so does any quest whose name repeats within its
 * section, with the reward recipe added when that alone doesn't tell the rows apart.
 */
const questSubtitle = (
  row: QuestEntryRow,
  villager: undefined | VillagerId,
  questType: QuestType,
  duplicateNames: Set<string>,
  locale: LocaleCode,
): string | undefined => {
  if (villager === undefined) {
    return undefined;
  }
  const duplicated = duplicateNames.has(row.displayName);
  if (questType !== "fetch" && questType !== "heart" && !duplicated) {
    return undefined;
  }
  const villagerName = getName("villagers", villager, locale);
  const rewardRecipeName =
    questType === "fetch" ? fetchRewardRecipeName(row.id, locale) : undefined;
  return duplicated && hasText(rewardRecipeName)
    ? /* @wc-include */ `${villagerName} · ${rewardRecipeName}`
    : villagerName;
};

const fetchRewardRecipeName = (id: QuestId, locale: LocaleCode): string | undefined => {
  const { rewardRecipeId } = trackerData.quests.fetch[id];
  return rewardRecipeId === undefined ? undefined : getName("recipes", rewardRecipeId, locale);
};

export { buildQuestSections, CRAVING_PLACEHOLDER_ID, QUEST_TYPE_ORDER };
export type { CravingQuestRow, QuestEntryRow, QuestRow, QuestSection };
