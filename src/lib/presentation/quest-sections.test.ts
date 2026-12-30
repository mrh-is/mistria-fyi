import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import { PREGNANCY_QUEST_IDS } from "#lib/engine/craving-quest.js";
import { QUEST_TYPE_ORDER, buildQuestSections } from "#lib/presentation/quest-sections.js";
import type { QuestRow, QuestSection } from "#lib/presentation/quest-sections.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  QuestId,
  QuestType,
  VillagerId,
  VillagerRelationship,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import { recordKeys } from "#lib/utils/record.js";

const married = (villager: string): Partial<Record<VillagerId, VillagerRelationship>> => ({
  [villager as VillagerId]: "married",
});

const section = (sections: QuestSection[], questType: QuestType): QuestSection => {
  const found = sections.find((questSection) => questSection.questType === questType);
  if (!found) {
    throw new Error(`No ${questType} section`);
  }
  return found;
};

const fetchSubtitles = (locale: LocaleCode): string[] =>
  section(buildQuestSections(makeCompletedState(), locale), "fetch")
    .rows.map((row) => row.subtitle)
    .filter((subtitle) => subtitle !== undefined);

const cravingRow = (completed: ProgressState): QuestRow | undefined =>
  section(buildQuestSections(completed, "en"), "heart").rows.find((row) => row.kind === "craving");

const questChain = ({ questType, rows }: QuestSection) => {
  const chain = trackerData.questOrder[questType];
  return chain ? [{ chain, ids: rows.map((row) => row.id) }] : [];
};

const compareHeartQuest = (left: { level: number; villager: string }, right: typeof left): number =>
  nameCollator("en").compare(left.villager, right.villager) || left.level - right.level;

describe(buildQuestSections, () => {
  const sections = buildQuestSections(makeCompletedState(), "en");

  it("returns one non-empty section per quest type, in display order", () => {
    expect(sections.map((questSection) => questSection.questType)).toStrictEqual(
      QUEST_TYPE_ORDER.filter((type) =>
        recordKeys(trackerData.quests[type]).some((id) => !PREGNANCY_QUEST_IDS.has(id)),
      ),
    );

    for (const questSection of sections) {
      expect(questSection.rows.length).toBeGreaterThan(0);
    }
  });

  it("never lists a pregnancy quest as its own row", () => {
    const questIds = sections.flatMap((questSection) =>
      questSection.rows.filter((row) => row.kind === "quest").map((row) => row.id),
    );
    for (const id of questIds) {
      expect(PREGNANCY_QUEST_IDS.has(id)).toBe(false);
    }
  });

  it("lists every other quest exactly once", () => {
    const expected = QUEST_TYPE_ORDER.flatMap((type) =>
      recordKeys(trackerData.quests[type]).filter((id) => !PREGNANCY_QUEST_IDS.has(id)),
    );
    const listed = sections.flatMap((questSection) =>
      questSection.rows.filter((row) => row.kind === "quest").map((row) => row.id),
    );

    expect(listed.toSorted()).toStrictEqual(expected.toSorted());
  });

  it("follows the game's chain order where one exists", () => {
    const orderedSections = sections.flatMap((value) => questChain(value));
    for (const { chain, ids } of orderedSections) {
      const chained = ids.filter((id) => chain.includes(id));

      expect(chained).toStrictEqual(chain.filter((id) => chained.includes(id)));
      expect(ids.slice(0, chained.length)).toStrictEqual(chained);
    }
  });

  it("sorts fetch quests by item name and labels each with its Villager", () => {
    const fetch = section(sections, "fetch").rows;
    const names = fetch.map((row) => row.displayName);

    expect(names).toStrictEqual(
      names.toSorted((left, right) => nameCollator("en").compare(left, right)),
    );

    const questRows = fetch.filter((row) => row.kind === "quest");
    for (const row of questRows) {
      const quest = trackerData.quests.fetch[row.id];

      expect(row.displayName).toBe(getName("items", quest.itemId, "en"));
      expect(row.subtitle).toContain(getName("villagers", quest.villager, "en"));
    }
  });

  it("joins a duplicate fetch quest's Villager & reward recipe with the locale's separator", () => {
    expect(fetchSubtitles("en").some((subtitle) => subtitle.includes(" · "))).toBe(true);

    const ja = fetchSubtitles("ja");

    expect(ja.some((subtitle) => subtitle.includes("・"))).toBe(true);
    expect(ja.some((subtitle) => subtitle.includes(" · "))).toBe(false);
  });

  it("groups heart quests by Villager in ascending heart level, with the craving row last", () => {
    const heart = section(sections, "heart").rows;

    expect(heart.at(-1)?.kind).toBe("craving");

    const keys = heart
      .filter((row) => row.kind === "quest")
      .map((row) => {
        const quest = trackerData.quests.heart[row.id];
        return { level: quest.heartLevel, villager: getName("villagers", quest.villager, "en") };
      });
    const sorted = keys.toSorted((left, right) => compareHeartQuest(left, right));

    expect(keys).toStrictEqual(sorted);
  });
});

describe("craving row", () => {
  const adelinePregnancy = "adeline_pregnancy_request" as QuestId;

  it("is a placeholder before marriage", () => {
    expect(cravingRow(makeCompletedState())).toMatchObject({
      completed: false,
      displayName: "A Craving",
      id: "craving_synthetic",
      kind: "craving",
      questId: undefined,
      subtitle: undefined,
    });
  });

  it("is absent when the spouse has no pregnancy quest", () => {
    const completed = makeCompletedState({
      childChoice: "yes",
      villagerRelationships: married("balor"),
    });

    expect(cravingRow(completed)).toBeUndefined();
  });

  it("tracks the spouse's pregnancy quest", () => {
    const completed = makeCompletedState({
      childChoice: "yes",
      questStates: { [adelinePregnancy]: "completed" },
      villagerRelationships: married("adeline"),
    });

    expect(cravingRow(completed)).toMatchObject({
      completed: true,
      id: adelinePregnancy,
      questId: adelinePregnancy,
      subtitle: getName("villagers", "adeline" as VillagerId, "en"),
    });
  });
});
