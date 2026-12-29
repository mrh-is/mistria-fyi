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
import { displayQuestName } from "#lib/utils/en-grammar.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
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
  readonly displayName: string;
  readonly id: QuestId;
  readonly kind: "quest";
  readonly sources: readonly Source[];
  readonly subtitle?: string;
  readonly visibility?: VisibilityCondition;
}

/** The craving quest, standing in for the spouse's pregnancy quest. */
interface CravingQuestRow {
  readonly completed: boolean;
  readonly displayName: string;
  /** The row's key: the spouse's pregnancy quest, or `CRAVING_PLACEHOLDER_ID` before marriage. */
  readonly id: QuestId;
  readonly kind: "craving";
  /** The pregnancy quest the row toggles; absent before marriage, when the row is inert. */
  readonly questId?: QuestId;
  readonly subtitle?: string;
  readonly villagerId?: VillagerId;
}

type QuestRow = CravingQuestRow | QuestEntryRow;

interface QuestSection {
  readonly questType: QuestType;
  readonly rows: readonly QuestRow[];
}

/** Sort keys that the section comparator reads but that the rendered rows don't need. */
interface SortableRow {
  readonly heartLevel?: number;
  readonly row: CravingQuestRow | Stateful<QuestEntryRow>;
  readonly villager?: VillagerId;
}

/**
 * Every quest section in display order, rows sorted and labeled. Pregnancy quests never appear on
 * their own; the craving row stands in for them at the end of the heart section, and it drops out
 * when it doesn't apply. Sections with no rows are omitted.
 */
const buildQuestSections = (completed: ProgressState, locale: LocaleCode): QuestSection[] =>
  QUEST_TYPE_ORDER.map((questType) => ({
    questType,
    rows: sectionRows(questType, completed, locale),
  })).filter(({ rows }) => rows.length > 0);

/** One section's rows, sorted & labeled. */
const sectionRows = (
  questType: QuestType,
  completed: ProgressState,
  locale: LocaleCode,
): QuestRow[] => {
  const quests = recordEntries(trackerData.quests[questType])
    .filter(([id]) => !PREGNANCY_QUEST_IDS.has(id))
    .map(([id]) => questRow(questType, id, locale));
  const craving =
    questType === "heart" ? inLocale(locale, () => cravingRow(completed, locale)) : undefined;
  const sortable = [...quests, ...(craving ? [craving] : [])].toSorted(
    comparator(questType, locale),
  );
  const duplicateNames = findDuplicateNames(sortable.map(({ row }) => row.displayName));
  for (const { row, villager } of sortable) {
    if (row.kind === "quest") {
      row.subtitle = inLocale(locale, () =>
        questSubtitle(row, villager, { duplicateNames, locale, questType }),
      );
    }
  }
  return sortable.map(({ row }) => row);
};

type RowComparator = (left: SortableRow, right: SortableRow) => number;

/** Where the game's chain puts a quest; one it doesn't list goes last. */
const chainPosition = (chainOrder: readonly QuestId[], { row }: SortableRow): number => {
  const index = chainOrder.indexOf(row.id);
  return index === -1 ? chainOrder.length : index;
};

const compareVillagers = (locale: LocaleCode): RowComparator => {
  const collator = nameCollator(locale);
  const villagerName = ({ villager }: SortableRow): string =>
    villager === undefined ? "" : getName("villagers", villager, locale);
  return (left, right) => collator.compare(villagerName(left), villagerName(right));
};

/** The craving last, then by villager & heart level. */
const compareHeartQuests = (locale: LocaleCode): RowComparator => {
  const byVillager = compareVillagers(locale);
  return (left, right) =>
    Number(left.row.kind === "craving") - Number(right.row.kind === "craving") ||
    byVillager(left, right) ||
    (left.heartLevel ?? 0) - (right.heartLevel ?? 0);
};

/** By name, & by villager as well where many quests share a name. */
const compareNames = (questType: QuestType, locale: LocaleCode): RowComparator => {
  const collator = nameCollator(locale);
  const byVillager = compareVillagers(locale);
  return (left, right) =>
    collator.compare(left.row.displayName, right.row.displayName) ||
    (questType === "fetch" ? byVillager(left, right) : 0);
};

const comparator = (questType: QuestType, locale: LocaleCode): RowComparator => {
  const chainOrder = trackerData.questOrder[questType] ?? [];
  const byDetails =
    questType === "heart" ? compareHeartQuests(locale) : compareNames(questType, locale);
  return (left, right) =>
    chainPosition(chainOrder, left) - chainPosition(chainOrder, right) || byDetails(left, right);
};

const cravingRow = (completed: ProgressState, locale: LocaleCode): SortableRow | undefined => {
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

const findDuplicateNames = (names: readonly string[]): Set<string> => {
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

interface QuestSubtitleContext {
  readonly duplicateNames: ReadonlySet<string>;
  readonly locale: LocaleCode;
  readonly questType: QuestType;
}

/**
 * Fetch & heart quests name their Villager; so does any quest whose name repeats within its
 * section, with the reward recipe added when that alone doesn't tell the rows apart.
 */
const questSubtitle = (
  row: QuestEntryRow,
  villager: undefined | VillagerId,
  { questType, duplicateNames, locale }: QuestSubtitleContext,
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
