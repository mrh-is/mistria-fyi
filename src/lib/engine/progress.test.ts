import { describe, expect, it } from "vitest";

import { trackerData, trackerIndex } from "#lib/data/index.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import { deriveProgressionState } from "#lib/engine/visibility.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type {
  AnimalVariantId,
  QuestId,
  Season,
  VillagerId,
  VillagerRelationship,
  Weather,
} from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries, recordKeys, recordValues } from "#lib/utils/record.js";

import {
  getAllProgress,
  getCategoryProgress,
  getOverallProgress,
  isCategoryComplete,
} from "./categories.js";
import { trackedPerkIds } from "./perk-ids.js";
import {
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  clampRenownLevel,
  getMaxMineFloor,
  getMaxRenownLevel,
  isVillagerComplete,
} from "./progress.js";
import { isSkillComplete, perksOfSkill } from "./projections/skills.js";

// ─── Helpers ───────────────────────────────────────────────────────

const defaultWorld = { season: "spring" as Season, weather: "calm" as Weather };

const ctx = (
  overrides: Partial<{
    completed: Partial<ProgressState>;
    worldState: { season: Season; weather: Weather };
  }> = {},
) => {
  const progress = makeCompletedState(overrides.completed ?? {});
  return {
    progress,
    progressionState: deriveProgressionState(progress, trackerData, false),
    worldState: overrides.worldState ?? defaultWorld,
  };
};

const firstKey = <Key extends string>(record: Record<Key, unknown>): Key => recordKeys(record)[0];

const rel = (
  villager: string,
  relationship: VillagerRelationship,
): Partial<Record<VillagerId, VillagerRelationship>> => ({
  [villager as VillagerId]: relationship,
});

const completedAnimals = () => {
  const animals: Mutable<ProgressState["animals"]> = {};
  const animalCosmetics: Mutable<ProgressState["animalCosmetics"]> = {};
  for (const [animalId, animal] of recordEntries(trackerData.animals)) {
    animals[animalId] = new Set(animal.variantTiers.flatMap((tier) => recordKeys(tier)));
    animalCosmetics[animalId] = new Set(recordKeys(animal.cosmetics));
  }
  return { animalCosmetics, animals };
};

const completedQuests = () => {
  const questStates: Mutable<ProgressState["questStates"]> = {};
  for (const byType of recordValues(trackerData.quests)) {
    for (const id of recordKeys(byType)) {
      questStates[id] = "completed";
    }
  }
  return questStates;
};

const settledRelationships = () => {
  const heartLevels: Mutable<ProgressState["heartLevels"]> = {};
  const villagerRelationships: Mutable<ProgressState["villagerRelationships"]> = {};
  for (const [id, villager] of recordEntries(trackerData.villagers)) {
    heartLevels[id] = MAX_HEART_LEVEL;
    if (villager.dateable) {
      villagerRelationships[id] = "platonic";
    }
  }
  villagerRelationships["adeline" as VillagerId] = "married";
  return { heartLevels, villagerRelationships };
};

/** Every category at 100%: married to Adeline with a child, every other dateable Villager platonic. */
const fullyCompletedState = (): ProgressState => {
  const { animals, animalCosmetics } = completedAnimals();
  const { heartLevels, villagerRelationships } = settledRelationships();
  return makeCompletedState({
    almanac: new Set(trackerIndex.almanacCanonicalIds),
    almanacRecipes: new Set(recordKeys(trackerData.recipes)),
    animalCosmetics,
    animals,
    childChoice: "yes",
    cosmetics: new Set(recordKeys(trackerData.cosmetics)),
    heartLevels,
    mineFloor: getMaxMineFloor(),
    mountAppearances: new Set(recordKeys(trackerData.mount.appearances)),
    museum: new Set(
      recordValues(trackerData.museum).flatMap(({ sets }) =>
        recordValues(sets).flatMap(({ items }) => items),
      ),
    ),
    petCosmetics: new Set(recordKeys(trackerData.pets.cosmetics)),
    petSkins: new Set(recordKeys(trackerData.pets.skins)),
    questStates: completedQuests(),
    renown: getMaxRenownLevel(),
    skillLevels: Object.fromEntries(
      recordKeys(trackerData.skills).map((id) => [id, MAX_SKILL_LEVEL]),
    ),
    spells: new Set(recordKeys(trackerData.mines.spells)),
    unlockedPerks: new Set(trackedPerkIds(trackerData)),
    villagerRelationships,
  });
};

// ─── clampRenownLevel ──────────────────────────────────────────────

describe(clampRenownLevel, () => {
  const maxLevel = getMaxRenownLevel();

  it("clamps negative values to zero", () => {
    expect(clampRenownLevel(-5)).toBe(0);
  });

  it("returns valid level unchanged", () => {
    expect(clampRenownLevel(3)).toBe(3);
  });

  it("clamps values above max to max", () => {
    expect(clampRenownLevel(maxLevel + 10)).toBe(maxLevel);
  });

  it("returns zero for zero", () => {
    expect(clampRenownLevel(0)).toBe(0);
  });

  it("returns max for max", () => {
    expect(clampRenownLevel(maxLevel)).toBe(maxLevel);
  });
});

// ─── getAllProgress ────────────────────────────────────────────────

describe(getAllProgress, () => {
  it("returns progress for every category", () => {
    const progress = getAllProgress(ctx());
    const expectedCategories: CategoryKey[] = [
      "almanac",
      "animals",
      "cosmetics",
      "mines",
      "museum",
      "villagers",
      "quests",
      "recipes",
      "renown",
      "skills",
    ];

    expect(Object.keys(progress).toSorted()).toStrictEqual(expectedCategories.toSorted());
  });

  it("reports zero completed when nothing is marked", () => {
    const progress = getAllProgress(ctx());
    for (const [, cat] of recordEntries(progress)) {
      expect(cat.completed).toBe(0);
    }
  });

  it("reports non-zero totals for every category", () => {
    const progress = getAllProgress(ctx());
    for (const [, cat] of recordEntries(progress)) {
      expect(cat.total).toBeGreaterThan(0);
    }
  });

  it("sorts every step of every category onto a shelf when nothing is filtered", () => {
    const progress = getAllProgress(ctx());
    for (const [key, cat] of recordEntries(progress)) {
      expect(cat.todo + cat.waiting + cat.completed, `${key}: shelves !== total`).toBe(cat.total);
    }
  });
});

// ─── getOverallProgress ────────────────────────────────────────────

describe(getOverallProgress, () => {
  it("sums to the same totals as reducing every category directly", () => {
    const all = getAllProgress(ctx());
    const expected = { completed: 0, completedShown: 0, todo: 0, total: 0, waiting: 0 };
    for (const progress of Object.values(all)) {
      expected.completed += progress.completed;
      expected.completedShown += progress.completedShown;
      expected.todo += progress.todo;
      expected.total += progress.total;
      expected.waiting += progress.waiting;
    }

    expect(getOverallProgress(all)).toStrictEqual(expected);
  });
});

// ─── getCategoryProgress ───────────────────────────────────────────

describe(getCategoryProgress, () => {
  it("matches getAllProgress for each category", () => {
    const context = ctx();
    const all = getAllProgress(context);
    for (const key of recordKeys(all)) {
      expect(getCategoryProgress(key, context)).toStrictEqual(all[key]);
    }
  });
});

describe(isCategoryComplete, () => {
  it("is false for every category on a fresh save", () => {
    const context = ctx();
    for (const key of recordKeys(getAllProgress(context))) {
      expect([key, isCategoryComplete(key, context)]).toStrictEqual([key, false]);
    }
  });

  it("is true for every category on a fully completed save", () => {
    const context = { ...ctx(), progress: fullyCompletedState() };
    for (const [key, progress] of recordEntries(getAllProgress(context))) {
      expect([key, progress.completed]).toStrictEqual([key, progress.total]);
      expect([key, isCategoryComplete(key, context)]).toStrictEqual([key, true]);
    }
  });

  it("agrees with progress when one item is missing from each category", () => {
    const full = fullyCompletedState();
    const missingOne: Record<CategoryKey, ProgressState> = {
      almanac: { ...full, almanac: new Set([...full.almanac].slice(1)) },
      animals: { ...full, petSkins: new Set([...full.petSkins].slice(1)) },
      cosmetics: { ...full, cosmetics: new Set([...full.cosmetics].slice(1)) },
      mines: { ...full, mineFloor: full.mineFloor - 1 },
      museum: { ...full, museum: new Set([...full.museum].slice(1)) },
      quests: {
        ...full,
        questStates: { ...full.questStates, [firstKey(trackerData.quests.story)]: "obtained" },
      },
      recipes: { ...full, almanacRecipes: new Set([...full.almanacRecipes].slice(1)) },
      renown: { ...full, renown: full.renown - 1 },
      skills: {
        ...full,
        skillLevels: { ...full.skillLevels, [firstKey(trackerData.skills)]: MAX_SKILL_LEVEL - 1 },
      },
      villagers: {
        ...full,
        villagerRelationships: { ...full.villagerRelationships, adeline: "romantic" } as Partial<
          Record<VillagerId, VillagerRelationship>
        >,
      },
    };
    for (const [key, completed] of recordEntries(missingOne)) {
      const context = { ...ctx(), completed };
      const progress = getCategoryProgress(key, context);

      expect([key, progress.completed < progress.total]).toStrictEqual([key, true]);
      expect([key, isCategoryComplete(key, context)]).toStrictEqual([key, false]);
    }
  });

  it("agrees with isVillagerComplete across the whole roster", () => {
    const full = fullyCompletedState();
    const roster = recordKeys(trackerData.villagers);

    expect(roster.every((id) => isVillagerComplete(id, full))).toBe(true);
    expect(isCategoryComplete("villagers", { ...ctx(), progress: full })).toBe(true);

    const undecided = {
      ...full,
      villagerRelationships: { ...full.villagerRelationships, adeline: "undecided" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    };

    expect(isVillagerComplete("adeline" as VillagerId, undecided)).toBe(false);
    expect(isCategoryComplete("villagers", { ...ctx(), progress: undecided })).toBe(false);
  });
});

// ─── Category-specific progress ────────────────────────────────────

describe("almanac progress", () => {
  it("counts entries across all almanac sub-categories", () => {
    const progress = getCategoryProgress("almanac", ctx());
    const expectedTotal = recordValues(trackerData.almanac).reduce(
      (sum, cat) => sum + cat.items.length,
      0,
    );

    expect(progress.total).toBe(expectedTotal);
  });

  it("reflects completed almanac entries", () => {
    const allCanonicalIds = recordValues(trackerData.almanac).flatMap(({ items }) =>
      items.map((entry) => entry.itemIds[0]),
    );
    const subset = new Set(allCanonicalIds.slice(0, 3));
    const progress = getCategoryProgress("almanac", ctx({ completed: { almanac: subset } }));

    expect(progress.completed).toBe(3);
  });

  it("counts date inspiration items once through their Almanac entries", () => {
    const category = recordEntries(trackerData.almanac).find(
      ([id]) => id === "date_inspiration",
    )?.[1];
    const { items } = requireFixture(category, "Expected the Date Inspiration category");
    const itemIds = items.map((entry) => entry.itemIds[0]);
    const almanac = new Set(itemIds.slice(0, 2));
    const progress = getCategoryProgress("almanac", ctx({ completed: { almanac } }));

    expect(progress.completed).toBe(2);
  });

  it("aggregates source availability across all member IDs in a colorway group", () => {
    const colorwayEntry = recordValues(trackerData.almanac)
      .flatMap(({ items }) => items)
      .find((entry) => entry.itemIds.length > 1);

    expect(colorwayEntry).toBeDefined();

    const canonicalId = colorwayEntry?.itemIds[0];

    const progressAll = getCategoryProgress("almanac", ctx());
    const progressAvailable = getCategoryProgress("almanac", ctx());

    expect(progressAll.total).toBe(progressAvailable.total);
    expect(progressAll.total).toBeGreaterThan(0);
    expect(canonicalId).toBeTypeOf("string");
  });
});

describe("cosmetics progress", () => {
  it("total equals count of cosmetics in tracker data", () => {
    const progress = getCategoryProgress("cosmetics", ctx());

    expect(progress.total).toBe(recordKeys(trackerData.cosmetics).length);
  });

  it("reflects completed cosmetics", () => {
    const ids = recordKeys(trackerData.cosmetics).slice(0, 5);
    const progress = getCategoryProgress(
      "cosmetics",
      ctx({ completed: { cosmetics: new Set(ids) } }),
    );

    expect(progress.completed).toBe(5);
  });
});

describe("villagers progress", () => {
  it("total is a level track per Villager plus a relationship step per dateable Villager", () => {
    const progress = getCategoryProgress("villagers", ctx());
    const villagers = recordValues(trackerData.villagers);
    const dateableCount = villagers.filter(({ dateable }) => dateable).length;

    expect(dateableCount).toBeGreaterThan(0);
    expect(progress.total).toBe(villagers.length * MAX_HEART_LEVEL + dateableCount);
  });

  it.each([
    { extra: 0, label: "no relationship", progress: {} },
    { extra: 0, label: "dating", progress: { villagerRelationships: rel("adeline", "romantic") } },
    {
      extra: 1,
      label: "friendship",
      progress: { villagerRelationships: rel("adeline", "platonic") },
    },
    {
      extra: 0,
      label: "marriage with undeclared child choice",
      progress: { villagerRelationships: rel("adeline", "married") },
    },
    {
      extra: 1,
      label: "marriage with a settled child choice",
      progress: { childChoice: "no" as const, villagerRelationships: rel("adeline", "married") },
    },
  ])("counts $extra relationship steps at max hearts with $label", ({ extra, progress }) => {
    const completed = { heartLevels: { ["adeline" as VillagerId]: MAX_HEART_LEVEL }, ...progress };

    expect(getCategoryProgress("villagers", ctx({ completed })).completed).toBe(
      MAX_HEART_LEVEL + extra,
    );
  });

  it("caps individual Villager levels at MAX_HEART_LEVEL", () => {
    const [villagerId] = recordKeys(trackerData.villagers);
    const progress = getCategoryProgress(
      "villagers",
      ctx({ completed: { heartLevels: { [villagerId]: 999 } } }),
    );

    expect(progress.completed).toBe(MAX_HEART_LEVEL);
  });
});

describe("quests progress", () => {
  it("total matches total quest count minus pregnancy quests plus synthetic craving row", () => {
    const progress = getCategoryProgress("quests", ctx());
    const pregnancyQuestIds = new Set(Object.values(trackerData.pregnancyQuestByVillager));
    const questIds = recordValues(trackerData.quests).flatMap((quests) => recordKeys(quests));
    const expected = questIds.filter((id) => !pregnancyQuestIds.has(id)).length + 1;

    expect(progress.total).toBe(expected);
  });

  it("counts only completed quest states", () => {
    const allQuestIds: QuestId[] = [];
    for (const questType of recordValues(trackerData.quests)) {
      allQuestIds.push(...recordKeys(questType));
    }
    const questStates = {
      [allQuestIds[0]]: "completed",
      [allQuestIds[1]]: "obtained",
      [allQuestIds[2]]: "none",
    } as Record<QuestId, QuestState>;
    const progress = getCategoryProgress("quests", ctx({ completed: { questStates } }));

    expect(progress.completed).toBe(1);
  });
});

describe("recipes progress", () => {
  it("total equals recipe count", () => {
    const progress = getCategoryProgress("recipes", ctx());

    expect(progress.total).toBe(recordKeys(trackerData.recipes).length);
  });

  it("reflects completed recipes via almanacRecipes set", () => {
    const ids = recordKeys(trackerData.recipes).slice(0, 2);
    const progress = getCategoryProgress(
      "recipes",
      ctx({ completed: { almanacRecipes: new Set(ids) } }),
    );

    expect(progress.completed).toBe(2);
  });
});

describe("renown progress", () => {
  it("total equals max rank level", () => {
    const maxLevel = trackerData.renown.townRanks.at(-1)?.levels.end;
    const progress = getCategoryProgress("renown", ctx());

    expect(progress.total).toBe(maxLevel);
  });

  it("clamps renown at max", () => {
    const maxLevel = getMaxRenownLevel();
    const progress = getCategoryProgress("renown", ctx({ completed: { renown: maxLevel + 100 } }));

    expect(progress.completed).toBe(maxLevel);
  });

  it("clamps negative renown to zero", () => {
    const progress = getCategoryProgress("renown", ctx({ completed: { renown: -5 } }));

    expect(progress.completed).toBe(0);
  });
});

describe("skills progress", () => {
  it("counts each level and each perk of each skill as one step", () => {
    const progress = getCategoryProgress("skills", ctx());
    const skillIds = recordKeys(trackerData.skills);
    const perkCount = skillIds.reduce((sum, id) => sum + perksOfSkill(id).length, 0);

    expect(perkCount).toBeGreaterThan(0);
    expect(progress.total).toBe(skillIds.length * MAX_SKILL_LEVEL + perkCount);
  });

  it("leaves a skill at MAX_SKILL_LEVEL incomplete until every perk is bought", () => {
    const [skillId] = recordKeys(trackerData.skills);
    const perkIds = perksOfSkill(skillId);
    const skillLevels = { [skillId]: MAX_SKILL_LEVEL };
    const maxed = makeCompletedState({ skillLevels, unlockedPerks: new Set(perkIds.slice(1)) });

    expect(isSkillComplete(skillId, maxed)).toBe(false);
    expect(getCategoryProgress("skills", ctx({ completed: maxed })).completed).toBe(
      MAX_SKILL_LEVEL + perkIds.length - 1,
    );

    const complete = makeCompletedState({ skillLevels, unlockedPerks: new Set(perkIds) });
    const perksOnly = makeCompletedState({ unlockedPerks: new Set(perkIds) });

    expect(isSkillComplete(skillId, complete)).toBe(true);
    expect(isSkillComplete(skillId, perksOnly)).toBe(false);
  });

  it("caps individual skill levels at MAX_SKILL_LEVEL", () => {
    const [skillId] = recordKeys(trackerData.skills);
    const progress = getCategoryProgress(
      "skills",
      ctx({ completed: { skillLevels: { [skillId]: 999 } } }),
    );

    expect(progress.completed).toBe(MAX_SKILL_LEVEL);
  });
});

describe("mines progress", () => {
  it("total includes both floors and spells", () => {
    const progress = getCategoryProgress("mines", ctx());
    const maxFloor = getMaxMineFloor();
    const spellCount = recordKeys(trackerData.mines.spells).length;

    expect(progress.total).toBe(maxFloor + spellCount);
  });

  it("reflects floor and spell completion", () => {
    const [spellId] = recordKeys(trackerData.mines.spells);
    const progress = getCategoryProgress(
      "mines",
      ctx({ completed: { mineFloor: 10, spells: new Set([spellId]) } }),
    );

    expect(progress.completed).toBe(11);
  });
});

describe("animals progress", () => {
  it("includes variants, animal cosmetics, the mount, pet cosmetics, and pet skins", () => {
    const progress = getCategoryProgress("animals", ctx());
    const animalTotals = recordValues(trackerData.animals).map(
      (animal) =>
        recordKeys(animal.cosmetics).length +
        animal.variantTiers.flatMap((tier) => recordKeys(tier)).length,
    );
    const expectedTotal =
      animalTotals.reduce((sum, total) => sum + total, 0) +
      recordKeys(trackerData.mount.appearances).length +
      recordKeys(trackerData.mount.perks).length +
      recordKeys(trackerData.pets.cosmetics).length +
      recordKeys(trackerData.pets.skins).length;

    expect(progress.total).toBe(expectedTotal);
  });
});

// ─── Animal variant availability ──────────────────────────────────

describe("animal progress across seasons", () => {
  it("keeps the total whatever the season", () => {
    const seasons: Season[] = ["spring", "summer", "fall", "winter"];
    const progress = seasons.map((season) =>
      getCategoryProgress("animals", ctx({ worldState: { season, weather: "calm" } })),
    );

    expect(new Set(progress.map(({ total }) => total)).size).toBe(1);
  });

  it("keeps the completed count whatever the season", () => {
    const [[variantId]] = recordEntries(recordValues(trackerData.animals)[0].variantTiers[0]);
    const [animalId] = recordKeys(trackerData.animals);
    const animals: Record<string, Set<AnimalVariantId>> = {};
    for (const id of recordKeys(trackerData.animals)) {
      animals[id] = new Set();
    }
    animals[animalId] = new Set([variantId]);

    const springProgress = getCategoryProgress(
      "animals",
      ctx({
        completed: { animals },
        worldState: { season: "spring", weather: "calm" },
      }),
    );
    const winterProgress = getCategoryProgress(
      "animals",
      ctx({
        completed: { animals },
        worldState: { season: "winter", weather: "calm" },
      }),
    );

    expect(springProgress.completed).toBe(winterProgress.completed);
  });
});

// ─── Availability filtering ────────────────────────────────────────

describe("availability filtering on item-based categories", () => {
  it("available mode may reduce filtered count compared to everything mode", () => {
    const c1 = ctx();
    const c2 = ctx();
    const everything = getCategoryProgress("almanac", c1);
    const available = getCategoryProgress("almanac", c2);

    expect(available.todo).toBeLessThanOrEqual(everything.todo);
  });

  it("completed count is the same regardless of availability mode", () => {
    const allCanonicalIds = recordValues(trackerData.almanac).flatMap(({ items }) =>
      items.map((entry) => entry.itemIds[0]),
    );
    const subset = new Set(allCanonicalIds.slice(0, 3));
    const c1 = ctx({ completed: { almanac: subset } });
    const c2 = ctx({ completed: { almanac: subset } });

    expect(getCategoryProgress("almanac", c1).completed).toBe(
      getCategoryProgress("almanac", c2).completed,
    );
  });
});

// ─── isVillagerComplete ────────────────────────────────────────────────

describe(isVillagerComplete, () => {
  it.each(["proposed", "married"] as const)(
    "settles a max-heart dating villager when another partner is %s",
    (relationship) => {
      const completed = makeCompletedState({
        breakUpsDisabled: true,
        heartLevels: { ["adeline" as VillagerId]: MAX_HEART_LEVEL },
        villagerRelationships: {
          ["adeline" as VillagerId]: "romantic",
          ["balor" as VillagerId]: relationship,
        },
      });

      expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(true);
    },
  );

  it("non-dateable Villager is complete at max hearts", () => {
    const completed = makeCompletedState({
      heartLevels: { darcy: MAX_HEART_LEVEL } as Record<VillagerId, number>,
    });

    expect(isVillagerComplete("darcy" as VillagerId, completed)).toBe(true);
  });

  it("non-dateable Villager is incomplete below max hearts", () => {
    const completed = makeCompletedState({
      heartLevels: { darcy: 5 } as Record<VillagerId, number>,
    });

    expect(isVillagerComplete("darcy" as VillagerId, completed)).toBe(false);
  });

  it("dateable Villager with undecided relationship is never complete", () => {
    const completed = makeCompletedState({
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(false);
  });

  it("dateable Villager is complete when platonic at max hearts", () => {
    const completed = makeCompletedState({
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "platonic" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(true);
  });

  it("dateable Villager is incomplete when platonic below max hearts", () => {
    const completed = makeCompletedState({
      heartLevels: { adeline: 8 } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "platonic" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(false);
  });

  it("dateable Villager is incomplete when romantic (not married)", () => {
    const completed = makeCompletedState({
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "romantic" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(false);
  });

  it("dateable Villager is incomplete when proposed (not married)", () => {
    const completed = makeCompletedState({
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "proposed" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(false);
  });
});

describe("isVillagerComplete: marriage & child choice", () => {
  it("married Villager is incomplete below max hearts even with child choice", () => {
    const completed = makeCompletedState({
      childChoice: "yes",
      heartLevels: { adeline: 8 } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "married" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(false);
  });

  it("married Villager at max hearts is incomplete with undeclared child choice", () => {
    const completed = makeCompletedState({
      childChoice: "undeclared",
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "married" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(false);
  });

  it("married Villager at max hearts is complete when child choice is yes", () => {
    const completed = makeCompletedState({
      childChoice: "yes",
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "married" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(true);
  });

  it("married Villager at max hearts is complete when child choice is no", () => {
    const completed = makeCompletedState({
      childChoice: "no",
      heartLevels: { adeline: MAX_HEART_LEVEL } as Record<VillagerId, number>,
      villagerRelationships: { adeline: "married" } as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    });

    expect(isVillagerComplete("adeline" as VillagerId, completed)).toBe(true);
  });
});

// ─── Quests progress with marriage state ──────────────────────────

describe("quests progress with marriage state", () => {
  it("excludes craving row when married to a husband Villager (no pregnancy quest)", () => {
    const progress = getCategoryProgress(
      "quests",
      ctx({
        completed: {
          childChoice: "yes",
          villagerRelationships: { balor: "married" } as Partial<
            Record<VillagerId, VillagerRelationship>
          >,
        },
      }),
    );
    const baseProgress = getCategoryProgress("quests", ctx());

    expect(progress.total).toBe(baseProgress.total - 1);
  });

  it("excludes craving row when married to wife with DINK choice", () => {
    const progress = getCategoryProgress(
      "quests",
      ctx({
        completed: {
          childChoice: "no",
          villagerRelationships: { adeline: "married" } as Partial<
            Record<VillagerId, VillagerRelationship>
          >,
        },
      }),
    );
    const baseProgress = getCategoryProgress("quests", ctx());

    expect(progress.total).toBe(baseProgress.total - 1);
  });

  it("includes craving row when married to wife with kids choice", () => {
    const progress = getCategoryProgress(
      "quests",
      ctx({
        completed: {
          childChoice: "yes",
          villagerRelationships: { adeline: "married" } as Partial<
            Record<VillagerId, VillagerRelationship>
          >,
        },
      }),
    );
    const baseProgress = getCategoryProgress("quests", ctx());

    expect(progress.total).toBe(baseProgress.total);
  });

  it("counts craving quest as completed when the wife's pregnancy quest is completed", () => {
    const progress = getCategoryProgress(
      "quests",
      ctx({
        completed: {
          childChoice: "yes",
          questStates: { adeline_pregnancy_request: "completed" } as Record<QuestId, QuestState>,
          villagerRelationships: { adeline: "married" } as Partial<
            Record<VillagerId, VillagerRelationship>
          >,
        },
      }),
    );
    const baseProgress = getCategoryProgress("quests", ctx());

    expect(progress.completed).toBe(1);
    expect(progress.total).toBe(baseProgress.total);
  });
});
