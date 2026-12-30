import { describe, expect, it } from "vitest";

import { trackerData as actualTrackerData } from "#lib/data/index.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import { deepMerge } from "#lib/test-utils/deep-partial.js";
import type { DeepPartial } from "#lib/test-utils/deep-partial.js";
import type {
  MinesBiomeId,
  MountAppearanceId,
  PerkId,
  QuestId,
  QuestType,
  RecipeId,
  SkillId,
  StoreId,
  StoryQuest,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import { deriveProgressionState } from "./visibility.js";
import { canPlanConditionMutations } from "./visibility/can-plan-condition.js";
import { planConditionMutations as planCondition } from "./visibility/condition-mutations.js";
import type { ConditionMutation } from "./visibility/condition-mutations.js";
import { isConditionVisible } from "./visibility/conditions.js";
import type { UserProgressionState } from "./visibility/conditions.js";

const makeState = (overrides: Partial<UserProgressionState> = {}): UserProgressionState => ({
  hasUpperFloor: false,
  heartLevels: {},
  isDating: false,
  knownVillagers: new Set(),
  marriedVillager: undefined,
  mineFloor: 0,
  questVisibility: {},
  reachedSeason: "spring" as const,
  renown: 0,
  showSpoilers: false,
  skillLevels: {},
  unlockedPerks: new Set(),
  ...overrides,
});

const makeTrackerData = (overrides: DeepPartial<TrackerData> = {}): TrackerData => {
  const defaults: TrackerData = {
    almanac: {},
    animals: {},
    categoryVisibility: {
      cooking: { type: "always" },
      crown: { type: "always" },
      fetch: { type: "always" },
      heart: { type: "always" },
      mission: { type: "always" },
      story: { type: "always" },
    },
    cosmeticSlots: {},
    cosmetics: {},
    dates: {},
    festivals: {},
    items: {},
    mines: { biomes: [], monsters: {}, seals: [], spells: {} },
    mount: { appearances: {}, perks: {} },
    museum: {},
    perkTierLevels: [1, 15, 30, 45, 60],
    pets: { cosmetics: {}, skins: {} },
    pregnancyQuestByVillager: {},
    questOrder: {},
    quests: {
      cooking: {},
      crown: {},
      fetch: {},
      heart: {},
      mission: {},
      story: {},
    },
    recipes: {},
    renown: { rewards: [], townRanks: [] },
    skills: {},
    stations: {},
    stores: {},
    treasureChestTiers: {},
    version: "test",
    villagers: {},
  };
  return deepMerge(defaults, overrides);
};

const makeStoreGatedData = () => {
  const questId = "test_unlock" as QuestId;
  const completion = {
    state: "completed",
    storeId: "test_store" as StoreId,
    type: "storeUnlock",
  } as const;
  const recipe = { recipeId: "test_recipe" as RecipeId, type: "recipeVisible" } as const;
  const data = makeTrackerData({
    quests: { story: { [questId]: { sources: [] } } },
    recipes: { [recipe.recipeId]: { visibility: completion } },
    stores: { [completion.storeId]: { visibility: { questId, type: "questCompleted" } } },
  });
  return { completion, data, questId, recipe };
};

describe("isConditionVisible: references to owning records", () => {
  it("resolves the first floor of a biome for both disclosure and progress recording", () => {
    const biomeId = "test_biome" as MinesBiomeId;
    const data = makeTrackerData({
      mines: { biomes: [{ floors: { end: 56, start: 37 }, id: biomeId }] },
    });
    const condition: VisibilityCondition = { biomeId, type: "biomeReached" };
    const before = makeCompletedState({ mineFloor: 36 });
    const at = makeCompletedState({ mineFloor: 37 });

    expect(isConditionVisible(condition, deriveProgressionState(before, data, false))).toBe(false);
    expect(isConditionVisible(condition, deriveProgressionState(at, data, false))).toBe(true);
    expect(planCondition(condition, before, data)).toStrictEqual([
      { floor: 37, type: "mineFloor" },
    ]);
  });

  it("distinguishes an offered store unlock from a completed one", () => {
    const { completion, data, questId } = makeStoreGatedData();
    const obtained = makeCompletedState({ questStates: { [questId]: "obtained" } });
    const offered = deriveProgressionState(obtained, data, false);

    expect(isConditionVisible({ ...completion, state: "available" }, offered)).toBe(true);
    expect(isConditionVisible(completion, offered)).toBe(false);
  });

  it("resolves a recipe gate through its store for disclosure and progress recording", () => {
    const { data, questId, recipe } = makeStoreGatedData();
    const obtained = makeCompletedState({ questStates: { [questId]: "obtained" } });
    const completed = makeCompletedState({ questStates: { [questId]: "completed" } });

    expect(isConditionVisible(recipe, deriveProgressionState(obtained, data, false))).toBe(false);
    expect(isConditionVisible(recipe, deriveProgressionState(completed, data, false))).toBe(true);
    expect(canPlanConditionMutations(recipe, data)).toBe(true);
    expect(planCondition(recipe, obtained, data)).toStrictEqual([
      { questId, type: "questCompleted" },
    ]);
  });

  it("resolves a rank quest’s preceding rank when rank widths differ", () => {
    const questId = "test_rank_quest" as QuestId;
    const condition = { questId, type: "previousTownRank" } as const;
    const data = makeTrackerData({
      quests: { story: { [questId]: { sources: [], townRankLevel: 20 } } },
      renown: {
        townRanks: [
          { levels: { end: 6, start: 0 } },
          { levels: { end: 19, start: 7 } },
          { levels: { end: 20, start: 20 } },
        ],
      },
    });
    const before = makeCompletedState({ renown: 6 });
    const at = makeCompletedState({ renown: 7 });

    expect(isConditionVisible(condition, deriveProgressionState(before, data, false))).toBe(false);
    expect(isConditionVisible(condition, deriveProgressionState(at, data, false))).toBe(true);
    expect(planCondition(condition, before, data)).toStrictEqual([
      { level: 7, type: "renownLevel" },
    ]);
  });

  it.each<[VisibilityCondition, ConditionMutation]>([
    [
      {
        questId: "heart_quest" as QuestId,
        type: "heartQuestLevel",
        villagerId: "villager" as VillagerId,
      },
      { level: 4, type: "heartLevel", villagerId: "villager" as VillagerId },
    ],
    [
      { mountAppearanceId: "mount" as MountAppearanceId, type: "mountVisible" },
      { floor: 12, type: "mineFloor" },
    ],
    [
      { perkId: "perk" as PerkId, type: "perkTierReached" },
      { level: 15, skillId: "skill" as SkillId, type: "skillLevel" },
    ],
    [
      { questType: "crown", type: "questCategoryVisible" },
      { level: 40, type: "renownLevel" },
    ],
  ])("resolves %j from its owning record", (condition, mutation) => {
    const heartQuests = { ["heart_quest" as QuestId]: { heartLevel: 4, sources: [] } };
    const mount = { sources: [], visibility: { floor: 12, type: "mineFloor" } } as const;
    const skill = { perkTiers: [{}, { ["perk" as PerkId]: {} }] } as const;
    const data = makeTrackerData({
      categoryVisibility: { crown: { level: 40, type: "renownLevel" } },
      mount: { appearances: { ["mount" as MountAppearanceId]: mount } },
      quests: { heart: heartQuests },
      skills: { ["skill" as SkillId]: skill },
      villagers: { ["villager" as VillagerId]: {} },
    });
    const progress = makeCompletedState({});

    expect(isConditionVisible(condition, deriveProgressionState(progress, data, false))).toBe(
      false,
    );
    expect(planCondition(condition, progress, data)).toStrictEqual([mutation]);
  });

  it("keeps a gate hidden & unplannable when its record is missing", () => {
    const data = makeTrackerData();
    const condition = { recipeId: "missing" as RecipeId, type: "recipeVisible" } as const;
    const state = deriveProgressionState(makeCompletedState({}), data, false);

    expect(isConditionVisible(condition, state)).toBe(false);
    expect(canPlanConditionMutations(condition, data)).toBe(false);
  });
});

describe("isConditionVisible: quest gates", () => {
  it.each([
    ["stone_refinery", "stone_refinery"],
    ["dragon_forge", "find_the_magic_key"],
  ] as const)("requires the %s station quest to be completed", (stationId, quest) => {
    const questId = quest as QuestId;
    const condition = { stationId, type: "station" } as const;
    const stations = { [stationId]: { unlockQuestId: questId } };

    expect(isConditionVisible(condition, makeState({ stations }))).toBe(false);
    expect(
      isConditionVisible(
        condition,
        makeState({
          questVisibility: { [questId]: "available" },
          stations,
        }),
      ),
    ).toBe(false);
    expect(
      isConditionVisible(
        condition,
        makeState({
          questVisibility: { [questId]: "completed" },
          stations,
        }),
      ),
    ).toBe(true);
  });

  it("reveals the next town rank quest only after reaching its preceding rank", () => {
    const ids = [
      "reach_copper_star_town_rank",
      "reach_ruby_star_town_rank",
      "reach_iron_star_town_rank",
      "reach_sapphire_star_town_rank",
      "reach_silver_star_town_rank",
      "reach_emerald_star_town_rank",
      "reach_gold_star_town_rank",
      "reach_diamond_star_town_rank",
      "reach_mistril_star_town_rank",
    ] as QuestId[];

    expect(ids).toHaveLength(9);

    for (const [index, id] of ids.entries()) {
      const quest = actualTrackerData.quests.story[id];

      const level = (index + 1) * 10;

      const visibleAt = (renown: number) =>
        isConditionVisible(
          quest.visibility,
          deriveProgressionState(makeCompletedState({ renown }), actualTrackerData, false),
        );

      expect([id, visibleAt(0)]).toStrictEqual([id, false]);
      expect([id, visibleAt(level - 1)]).toStrictEqual([id, false]);
      expect([id, visibleAt(level)]).toStrictEqual([id, true]);
    }
  });

  it("always returns true", () => {
    expect(isConditionVisible({ type: "always" }, makeState())).toBe(true);
  });

  it("questCompleted checks questVisibility", () => {
    const state = makeState({
      questVisibility: { ["repair_the_inn" as QuestId]: "completed" },
    });

    expect(
      isConditionVisible({ questId: "repair_the_inn" as QuestId, type: "questCompleted" }, state),
    ).toBe(true);
    expect(
      isConditionVisible({ questId: "other_quest" as QuestId, type: "questCompleted" }, state),
    ).toBe(false);
  });

  it("questAvailable matches available or completed", () => {
    const state = makeState({
      questVisibility: {
        ["available_quest" as QuestId]: "available",
        ["completed_quest" as QuestId]: "completed",
        ["unavailable_quest" as QuestId]: "unavailable",
      },
    });

    expect(
      isConditionVisible({ questId: "available_quest" as QuestId, type: "questAvailable" }, state),
    ).toBe(true);
    expect(
      isConditionVisible({ questId: "completed_quest" as QuestId, type: "questAvailable" }, state),
    ).toBe(true);
    expect(
      isConditionVisible(
        { questId: "unavailable_quest" as QuestId, type: "questAvailable" },
        state,
      ),
    ).toBe(false);
  });
});

describe("isConditionVisible: villager & progress gates", () => {
  it("villagerKnown checks knownVillagers set", () => {
    const state = makeState({ knownVillagers: new Set(["holt" as VillagerId]) });

    expect(
      isConditionVisible({ type: "villagerKnown", villagerId: "holt" as VillagerId }, state),
    ).toBe(true);
    expect(
      isConditionVisible({ type: "villagerKnown", villagerId: "caldarus" as VillagerId }, state),
    ).toBe(false);
  });

  it("skillLevel checks >= threshold", () => {
    const state = makeState({ skillLevels: { ["farming" as SkillId]: 30 } });

    expect(
      isConditionVisible({ level: 30, skillId: "farming" as SkillId, type: "skillLevel" }, state),
    ).toBe(true);
    expect(
      isConditionVisible({ level: 31, skillId: "farming" as SkillId, type: "skillLevel" }, state),
    ).toBe(false);
    expect(
      isConditionVisible({ level: 1, skillId: "mining" as SkillId, type: "skillLevel" }, state),
    ).toBe(false);
  });

  it("perkUnlocked checks set membership", () => {
    const state = makeState({ unlockedPerks: new Set(["magic_design" as PerkId]) });

    expect(
      isConditionVisible({ perkId: "magic_design" as PerkId, type: "perkUnlocked" }, state),
    ).toBe(true);
    expect(
      isConditionVisible({ perkId: "other_perk" as PerkId, type: "perkUnlocked" }, state),
    ).toBe(false);
  });

  it("mineFloor checks >= floor", () => {
    const state = makeState({ mineFloor: 40 });

    expect(isConditionVisible({ floor: 40, type: "mineFloor" }, state)).toBe(true);
    expect(isConditionVisible({ floor: 41, type: "mineFloor" }, state)).toBe(false);
  });

  it("heartLevel checks heartLevels >= level", () => {
    const state = makeState({ heartLevels: { ["ryis" as VillagerId]: 4 } });

    expect(
      isConditionVisible({ level: 4, type: "heartLevel", villagerId: "ryis" as VillagerId }, state),
    ).toBe(true);
    expect(
      isConditionVisible({ level: 5, type: "heartLevel", villagerId: "ryis" as VillagerId }, state),
    ).toBe(false);
  });

  it("renownLevel checks >= level", () => {
    const state = makeState({ renown: 50 });

    expect(isConditionVisible({ level: 50, type: "renownLevel" }, state)).toBe(true);
    expect(isConditionVisible({ level: 51, type: "renownLevel" }, state)).toBe(false);
  });

  it("married checks marriedVillager", () => {
    const state = makeState({ marriedVillager: "adeline" as VillagerId });

    expect(
      isConditionVisible({ type: "married", villagerId: "adeline" as VillagerId }, state),
    ).toBe(true);
    expect(isConditionVisible({ type: "married", villagerId: "reina" as VillagerId }, state)).toBe(
      false,
    );
  });
});

describe("isConditionVisible: combined conditions & spoilers", () => {
  it("and requires all sub-conditions", () => {
    const state = makeState({ mineFloor: 20, renown: 30 });
    const condition: VisibilityCondition = {
      conditions: [
        { floor: 20, type: "mineFloor" },
        { level: 30, type: "renownLevel" },
      ],
      type: "and",
    };

    expect(isConditionVisible(condition, state)).toBe(true);

    const stateLow = makeState({ mineFloor: 20, renown: 10 });

    expect(isConditionVisible(condition, stateLow)).toBe(false);
  });

  it("or requires any sub-condition", () => {
    const condition: VisibilityCondition = {
      conditions: [
        { floor: 20, type: "mineFloor" },
        { level: 30, type: "renownLevel" },
      ],
      type: "or",
    };

    expect(isConditionVisible(condition, makeState({ mineFloor: 20 }))).toBe(true);
    expect(isConditionVisible(condition, makeState({ renown: 30 }))).toBe(true);
    expect(isConditionVisible(condition, makeState())).toBe(false);
  });

  it("showSpoilers bypasses all conditions", () => {
    const state = makeState({ showSpoilers: true });

    expect(isConditionVisible({ questId: "any" as QuestId, type: "questCompleted" }, state)).toBe(
      true,
    );
    expect(
      isConditionVisible(
        {
          conditions: [
            { floor: 100, type: "mineFloor" },
            { level: 100, type: "renownLevel" },
          ],
          type: "and",
        },
        state,
      ),
    ).toBe(true);
  });
});

describe(canPlanConditionMutations, () => {
  it("returns true for invertible primitives", () => {
    expect(canPlanConditionMutations({ questId: "q" as QuestId, type: "questCompleted" })).toBe(
      true,
    );
    expect(
      canPlanConditionMutations({ level: 10, skillId: "s" as SkillId, type: "skillLevel" }),
    ).toBe(true);
    expect(canPlanConditionMutations({ floor: 10, type: "mineFloor" })).toBe(true);
    expect(canPlanConditionMutations({ perkId: "p" as PerkId, type: "perkUnlocked" })).toBe(true);
    expect(canPlanConditionMutations({ type: "married", villagerId: "n" as VillagerId })).toBe(
      true,
    );
  });

  it("returns false for isDating (requires Villager choice)", () => {
    expect(canPlanConditionMutations({ type: "isDating" })).toBe(false);
  });

  it("returns false for villagerKnown", () => {
    expect(
      canPlanConditionMutations({ type: "villagerKnown", villagerId: "n" as VillagerId }),
    ).toBe(false);
  });

  it("returns false for and containing villagerKnown", () => {
    expect(
      canPlanConditionMutations({
        conditions: [
          { type: "villagerKnown", villagerId: "n" as VillagerId },
          { floor: 10, type: "mineFloor" },
        ],
        type: "and",
      }),
    ).toBe(false);
  });

  it("returns true for and of invertible conditions", () => {
    expect(
      canPlanConditionMutations({
        conditions: [
          { floor: 10, type: "mineFloor" },
          { level: 20, type: "renownLevel" },
        ],
        type: "and",
      }),
    ).toBe(true);
  });
});

const story = "story" as QuestType;
const crown = "crown" as QuestType;
const repairTheInn = "repair_the_inn" as QuestId;
const theSecondQuest = "the_second_quest" as QuestId;
const firstQuest = "first_quest" as QuestId;
const breakingTheFinalSeal = "breaking_the_final_seal" as QuestId;
const breakingTheFireSeal = "breaking_the_fire_seal" as QuestId;
const seridia = "seridia" as VillagerId;
const caldarus = "caldarus" as VillagerId;
const holt = "holt" as VillagerId;

describe("deriveProgressionState: quest & Villager visibility", () => {
  it("marks completed quests as completed", () => {
    const trackerData = makeTrackerData({
      quests: { [story]: { [repairTheInn]: { name: "Repair the Inn" } } },
    });
    const completed = makeCompletedState({
      questStates: { [repairTheInn]: "completed" },
    });

    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.questVisibility[repairTheInn]).toBe("completed");
  });

  it("marks obtained quests as available", () => {
    const trackerData = makeTrackerData({
      quests: {
        [story]: {
          [theSecondQuest]: {
            name: "Second",
            visibility: { questId: firstQuest, type: "questCompleted" },
          },
        },
      },
    });
    const completed = makeCompletedState({
      questStates: { [theSecondQuest]: "obtained" },
    });

    const state = deriveProgressionState(completed, trackerData, false);

    // Obtained is unconditionally "available" even though its prerequisite isn't completed.
    expect(state.questVisibility[theSecondQuest]).toBe("available");
  });

  it("makes first story quest available when none completed", () => {
    const trackerData = makeTrackerData({
      quests: { [story]: { [firstQuest]: { name: "First" } } },
    });
    const completed = makeCompletedState();

    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.questVisibility[firstQuest]).toBe("available");
  });

  it("marks Villager as known when unlock quest is completed", () => {
    const trackerData = makeTrackerData({
      quests: {
        [story]: { [breakingTheFinalSeal]: { name: "Breaking the Final Seal" } },
      },
      villagers: {
        [seridia]: {
          birthday: { day: 1, season: "spring" },
          visibility: { questId: breakingTheFinalSeal, type: "questCompleted" },
        },
      },
    });

    const notYetCompleted = makeCompletedState();
    const notYetState = deriveProgressionState(notYetCompleted, trackerData, false);

    expect(notYetState.knownVillagers.has(seridia)).toBe(false);

    const completed = makeCompletedState({
      questStates: { [breakingTheFinalSeal]: "completed" },
    });
    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.knownVillagers.has(seridia)).toBe(true);
  });

  it("masks Villager heart level to 0 when Villager not known", () => {
    const trackerData = makeTrackerData({
      villagers: {
        [caldarus]: {
          birthday: { day: 1, season: "spring" },
          visibility: { questId: breakingTheFireSeal, type: "questCompleted" },
        },
      },
    });
    const completed = makeCompletedState({ heartLevels: { [caldarus]: 4 } });

    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.knownVillagers.has(caldarus)).toBe(false);
    expect(state.heartLevels[caldarus]).toBe(0);
  });

  it("passes through heart level when Villager is always-known", () => {
    const trackerData = makeTrackerData({
      villagers: {
        [holt]: {
          birthday: { day: 1, season: "spring" },
          dateable: true,
          visibility: { type: "always" },
        },
      },
    });
    const completed = makeCompletedState({ heartLevels: { [holt]: 5 } });

    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.knownVillagers.has(holt)).toBe(true);
    expect(state.heartLevels[holt]).toBe(5);
  });
});

const cascadedHeartGateFixture = () => {
  const ordered = "ordered" as QuestId;
  const dependent = "dependent" as QuestId;
  const secondCascade = "second_cascade" as QuestId;
  const condition: VisibilityCondition = { level: 3, type: "heartLevel", villagerId: holt };
  const data = makeTrackerData({
    categoryVisibility: { crown: condition },
    questOrder: { crown: [ordered] },
    quests: {
      crown: { [ordered]: {} },
      story: {
        [breakingTheFireSeal]: {
          heartLevelChanges: [{ level: 4, villagerId: holt }],
        },
        [dependent]: { visibility: condition },
        [secondCascade]: {
          heartLevelChanges: [{ level: 2, villagerId: holt }],
        },
      },
    },
    villagers: { [holt]: { birthday: { day: 1, season: "spring" } } },
  });
  const completed = makeCompletedState({
    heartLevels: { [holt]: 1 },
    questStates: { [breakingTheFireSeal]: "completed", [secondCascade]: "completed" },
  });
  return { completed, condition, data, dependent, ordered };
};

const orderedQuestGateFixture = () => {
  const prerequisite = "prerequisite" as QuestId;
  const ordered = "ordered" as QuestId;
  const dependent = "dependent" as QuestId;
  const condition: VisibilityCondition = { questId: prerequisite, type: "questAvailable" };
  const data = makeTrackerData({
    categoryVisibility: { crown: condition },
    questOrder: { crown: [ordered] },
    quests: {
      crown: { [ordered]: {} },
      story: {
        [dependent]: { visibility: condition },
        [prerequisite]: {},
      },
    },
  });
  const completed = makeCompletedState();
  return { completed, condition, data, dependent, ordered, prerequisite };
};

describe("deriveProgressionState: recorded progress & derived gates", () => {
  it("cascades heart level from heartLevelChanges once the triggering quest is completed", () => {
    const trackerData = makeTrackerData({
      quests: {
        [story]: {
          [breakingTheFireSeal]: {
            heartLevelChanges: [{ level: 4, villagerId: caldarus }],
            name: "Breaking the Fire Seal",
          },
        },
      },
      villagers: {
        [caldarus]: {
          birthday: { day: 1, season: "spring" },
          visibility: { questId: breakingTheFireSeal, type: "questCompleted" },
        },
      },
    });
    const completed = makeCompletedState({
      questStates: { [breakingTheFireSeal]: "completed" },
    });

    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.knownVillagers.has(caldarus)).toBe(true);
    expect(state.heartLevels[caldarus]).toBe(4);
  });

  it("uses recorded quest acquisition for ordered gates & derived availability for display", () => {
    const { completed, condition, data, dependent, ordered, prerequisite } =
      orderedQuestGateFixture();
    const state = deriveProgressionState(completed, data, false);

    expect(state.questVisibility[prerequisite]).toBe("available");
    expect(state.questVisibility[dependent]).toBe("available");
    expect(state.questVisibility[ordered]).toBe("unavailable");
    expect(isConditionVisible(condition, state)).toBe(true);

    completed.questStates[prerequisite] = "obtained";

    expect(deriveProgressionState(completed, data, false).questVisibility[ordered]).toBe(
      "available",
    );
  });

  it("uses raw heart levels for quest gates & maximum cascaded levels for display", () => {
    const { completed, condition, data, dependent, ordered } = cascadedHeartGateFixture();
    const state = deriveProgressionState(completed, data, false);

    expect(state.heartLevels[holt]).toBe(4);
    expect(state.questVisibility[ordered]).toBe("unavailable");
    expect(state.questVisibility[dependent]).toBe("unavailable");
    expect(isConditionVisible(condition, state)).toBe(true);
  });

  it("evaluates ordered villager-known gates from recorded progress", () => {
    const prerequisite = "prerequisite" as QuestId;
    const ordered = "ordered" as QuestId;
    const data = makeTrackerData({
      categoryVisibility: { crown: { type: "villagerKnown", villagerId: holt } },
      questOrder: { crown: [ordered] },
      quests: {
        crown: { [ordered]: {} },
        story: { [prerequisite]: {} },
      },
      villagers: {
        [holt]: {
          birthday: { day: 1, season: "spring" },
          visibility: { questId: prerequisite, type: "questAvailable" },
        },
      },
    });
    const completed = makeCompletedState();
    const state = deriveProgressionState(completed, data, false);

    expect(state.knownVillagers.has(holt)).toBe(true);
    expect(state.questVisibility[ordered]).toBe("unavailable");

    completed.questStates[prerequisite] = "obtained";

    expect(deriveProgressionState(completed, data, false).questVisibility[ordered]).toBe(
      "available",
    );
  });
});

const summitStairs = "repair_the_summit_stairs" as QuestId;

const generalStore = "repair_the_general_store" as QuestId;

const signScroll = "crop_sign_scroll_bundle" as QuestId;

const mission = "mission" as QuestType;

// Dependents first, so a single pass in key order reads prerequisites it hasn't evaluated yet.
const storyQuests: [QuestId, Partial<StoryQuest>][] = [
  [signScroll, { visibility: { questId: generalStore, type: "questAvailable" } }],
  [generalStore, { visibility: { questId: summitStairs, type: "questCompleted" } }],
];

const missionQuests: [QuestId, Partial<StoryQuest>][] = [[summitStairs, {}]];

const makeOrderedTrackerData = (
  questTypeOrder: QuestType[],
  storyEntries: typeof storyQuests,
): TrackerData => {
  const trackerData = makeTrackerData();
  const byType: Partial<Record<QuestType, typeof storyQuests>> = {
    [mission]: missionQuests,
    [story]: storyEntries,
  };
  const quests = Object.fromEntries(
    questTypeOrder.map((questType) => [questType, Object.fromEntries(byType[questType] ?? [])]),
  ) as TrackerData["quests"];
  return { ...trackerData, quests };
};

const allTypes = recordKeys(makeTrackerData().quests);

describe("deriveProgressionState: prerequisites on quests later in key order", () => {
  it("resolves a chain whose prerequisites come later in key order", () => {
    const trackerData = makeOrderedTrackerData(
      [story, ...allTypes.filter((questType) => questType !== story)],
      storyQuests,
    );
    const completed = makeCompletedState({ questStates: { [summitStairs]: "completed" } });

    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.questVisibility[generalStore]).toBe("available");
    expect(state.questVisibility[signScroll]).toBe("available");
  });

  it("produces identical visibility for every quest key order", () => {
    const completed = makeCompletedState({ questStates: { [summitStairs]: "completed" } });
    const typeOrders = [allTypes, [...allTypes].toReversed()];
    const storyOrders = [storyQuests, [...storyQuests].toReversed()];

    const results = typeOrders.flatMap((typeOrder) =>
      storyOrders.map(
        (storyOrder) =>
          deriveProgressionState(completed, makeOrderedTrackerData(typeOrder, storyOrder), false)
            .questVisibility,
      ),
    );
    for (const result of results) {
      expect(result).toStrictEqual(results[0]);
    }

    expect(results[0][signScroll]).toBe("available");
  });
});

describe("deriveProgressionState: prerequisites on quests later in key order: cycles", () => {
  it("leaves a prerequisite cycle unavailable", () => {
    const cycleA = "cycle_a" as QuestId;
    const cycleB = "cycle_b" as QuestId;
    const trackerData = makeTrackerData({
      quests: {
        [story]: {
          [cycleA]: { name: "A", visibility: { questId: cycleB, type: "questAvailable" } },
          [cycleB]: { name: "B", visibility: { questId: cycleA, type: "questAvailable" } },
        },
      },
    });

    const state = deriveProgressionState(makeCompletedState(), trackerData, false);

    expect(state.questVisibility[cycleA]).toBe("unavailable");
    expect(state.questVisibility[cycleB]).toBe("unavailable");
  });
});

type ScalarMutation = Extract<
  ConditionMutation,
  { type: "hasUpperFloor" | "mineFloor" | "reachedSeason" | "renownLevel" }
>;

const applyScalarMutation = (completed: Mutable<ProgressState>, mutation: ScalarMutation): void => {
  switch (mutation.type) {
    case "hasUpperFloor": {
      completed.hasUpperFloor = true;
      return;
    }
    case "mineFloor": {
      completed.mineFloor = mutation.floor;
      return;
    }
    case "reachedSeason": {
      completed.reachedSeason = mutation.season;
      return;
    }
    case "renownLevel": {
      completed.renown = mutation.level;
    }
  }
};

const applyKeyedMutation = (
  completed: Mutable<ProgressState>,
  mutation: Exclude<ConditionMutation, ScalarMutation>,
): void => {
  switch (mutation.type) {
    case "heartLevel": {
      completed.heartLevels[mutation.villagerId] = mutation.level;
      return;
    }
    case "married": {
      completed.villagerRelationships[mutation.villagerId] = "married";
      return;
    }
    case "perkUnlocked": {
      completed.unlockedPerks.add(mutation.perkId);
      return;
    }
    case "questCompleted": {
      completed.questStates[mutation.questId] = "completed";
      return;
    }
    case "skillLevel": {
      completed.skillLevels[mutation.skillId] = mutation.level;
    }
  }
};

const isScalarMutation = (mutation: ConditionMutation): mutation is ScalarMutation =>
  mutation.type === "hasUpperFloor" ||
  mutation.type === "mineFloor" ||
  mutation.type === "reachedSeason" ||
  mutation.type === "renownLevel";

const applyConditionMutation = (
  completed: Mutable<ProgressState>,
  mutation: ConditionMutation,
): void => {
  if (isScalarMutation(mutation)) {
    applyScalarMutation(completed, mutation);
  } else {
    applyKeyedMutation(completed, mutation);
  }
};

const planConditionMutations = (
  condition: VisibilityCondition,
  completed: Mutable<ProgressState>,
  data: TrackerData,
): void => {
  for (const mutation of planCondition(condition, completed, data)) {
    applyConditionMutation(completed, mutation);
  }
};

describe("planConditionMutations: non-invertible conditions & progress fields", () => {
  it("returns mutations without changing nested records or sets", () => {
    const completed = makeCompletedState();
    const before = makeCompletedState();
    const perkId = "test_perk" as PerkId;
    const mutations = planCondition(
      {
        conditions: [
          { level: 20, type: "renownLevel" },
          { perkId, type: "perkUnlocked" },
          { type: "married", villagerId: holt },
        ],
        type: "and",
      },
      completed,
      makeTrackerData(),
    );

    expect(completed).toStrictEqual(before);
    expect(mutations).toStrictEqual([
      { level: 20, type: "renownLevel" },
      { perkId, type: "perkUnlocked" },
      { type: "married", villagerId: holt },
    ]);
  });

  it("does nothing for always", () => {
    const completed = makeCompletedState();
    planConditionMutations({ type: "always" }, completed, makeTrackerData());

    expect(completed).toStrictEqual(makeCompletedState());
  });

  it("does nothing for villagerKnown (not invertible)", () => {
    const completed = makeCompletedState();
    planConditionMutations(
      { type: "villagerKnown", villagerId: holt },
      completed,
      makeTrackerData(),
    );

    expect(completed.questStates).toStrictEqual({});
  });

  it("sets mineFloor to max of current and required", () => {
    const completed = makeCompletedState({ mineFloor: 10 });
    planConditionMutations({ floor: 20, type: "mineFloor" }, completed, makeTrackerData());

    expect(completed.mineFloor).toBe(20);
  });

  it("does not lower mineFloor", () => {
    const completed = makeCompletedState({ mineFloor: 40 });
    planConditionMutations({ floor: 20, type: "mineFloor" }, completed, makeTrackerData());

    expect(completed.mineFloor).toBe(40);
  });

  it("sets renownLevel", () => {
    const completed = makeCompletedState({ renown: 5 });
    planConditionMutations({ level: 20, type: "renownLevel" }, completed, makeTrackerData());

    expect(completed.renown).toBe(20);
  });

  it("sets skillLevel", () => {
    const completed = makeCompletedState();
    const skillId = "cooking" as SkillId;
    planConditionMutations(
      { level: 15, skillId, type: "skillLevel" },
      completed,
      makeTrackerData(),
    );

    expect(completed.skillLevels[skillId]).toBe(15);
  });

  it("sets heartLevel", () => {
    const completed = makeCompletedState();
    planConditionMutations(
      { level: 6, type: "heartLevel", villagerId: holt },
      completed,
      makeTrackerData(),
    );

    expect(completed.heartLevels[holt]).toBe(6);
  });

  it("takes max of heartLevel", () => {
    const completed = makeCompletedState({ heartLevels: { [holt]: 8 } });
    planConditionMutations(
      { level: 6, type: "heartLevel", villagerId: holt },
      completed,
      makeTrackerData(),
    );

    expect(completed.heartLevels[holt]).toBe(8);
  });
});

describe("planConditionMutations: perks, dating, & marriage", () => {
  it("adds perkUnlocked", () => {
    const completed = makeCompletedState();
    const perkId = "magic_design" as PerkId;
    planConditionMutations({ perkId, type: "perkUnlocked" }, completed, makeTrackerData());

    expect(completed.unlockedPerks.has(perkId)).toBe(true);
  });

  it("does not modify state for isDating (requires Villager choice)", () => {
    const completed = makeCompletedState();
    planConditionMutations({ type: "isDating" }, completed, makeTrackerData());

    expect(Object.keys(completed.villagerRelationships)).toHaveLength(0);
  });

  it("sets villagerRelationships to married", () => {
    const completed = makeCompletedState();
    planConditionMutations({ type: "married", villagerId: holt }, completed, makeTrackerData());

    expect(completed.villagerRelationships[holt]).toBe("married");
  });
});

describe("planConditionMutations: quests & combined conditions", () => {
  it("marks quest as completed for questCompleted", () => {
    const trackerData = makeTrackerData({
      quests: { [story]: { [repairTheInn]: { name: "Repair the Inn" } } },
    });
    const completed = makeCompletedState();
    planConditionMutations(
      { questId: repairTheInn, type: "questCompleted" },
      completed,
      trackerData,
    );

    expect(completed.questStates[repairTheInn]).toBe("completed");
  });

  it("satisfies and by satisfying all sub-conditions", () => {
    const completed = makeCompletedState();
    const condition: VisibilityCondition = {
      conditions: [
        { floor: 20, type: "mineFloor" },
        { level: 30, type: "renownLevel" },
      ],
      type: "and",
    };
    planConditionMutations(condition, completed, makeTrackerData());

    expect(completed.mineFloor).toBe(20);
    expect(completed.renown).toBe(30);
  });

  it("satisfies or by picking the first invertible branch", () => {
    const completed = makeCompletedState();
    const condition: VisibilityCondition = {
      conditions: [
        { type: "villagerKnown", villagerId: holt },
        { floor: 20, type: "mineFloor" },
      ],
      type: "or",
    };
    planConditionMutations(condition, completed, makeTrackerData());

    expect(completed.mineFloor).toBe(20);
  });

  it("completes quest prerequisites when satisfying a chained quest", () => {
    const trackerData = makeTrackerData({
      quests: {
        [story]: {
          [firstQuest]: { name: "First" },
          [theSecondQuest]: {
            name: "Second",
            visibility: { questId: firstQuest, type: "questCompleted" },
          },
        },
      },
    });
    const completed = makeCompletedState();
    planConditionMutations(
      { questId: theSecondQuest, type: "questCompleted" },
      completed,
      trackerData,
    );

    expect(completed.questStates[firstQuest]).toBe("completed");
    expect(completed.questStates[theSecondQuest]).toBe("completed");
  });

  it("marks ordered chain predecessors completed for questAvailable", () => {
    const thirdCrown = "crown_3" as QuestId;
    const trackerData = makeTrackerData({
      categoryVisibility: { crown: { type: "always" } },
      questOrder: { crown: [firstQuest, theSecondQuest, thirdCrown] },
      quests: {
        [crown]: {
          [firstQuest]: { name: "Crown 1" },
          [theSecondQuest]: { name: "Crown 2" },
          [thirdCrown]: { name: "Crown 3" },
        },
      },
    });
    const completed = makeCompletedState();
    planConditionMutations({ questId: thirdCrown, type: "questAvailable" }, completed, trackerData);

    expect(completed.questStates[firstQuest]).toBe("completed");
    expect(completed.questStates[theSecondQuest]).toBe("completed");
    expect(completed.questStates[thirdCrown]).toBeUndefined();
  });
});

const disclosureThresholds = () => {
  const trackerData = makeTrackerData({
    quests: { [story]: { [repairTheInn]: { name: "Repair the Inn" } } },
  });
  const entityCondition: VisibilityCondition = {
    questId: repairTheInn,
    type: "questCompleted",
  };
  const sourceCondition: VisibilityCondition = { floor: 20, type: "mineFloor" };

  return { entityCondition, sourceCondition, trackerData };
};

describe("planConditionMutations → deriveProgressionState round-trips", () => {
  it("hides then reveals an entity after satisfying its condition", () => {
    const trackerData = makeTrackerData({
      quests: { [story]: { [repairTheInn]: { name: "Repair the Inn" } } },
    });
    const entityCondition: VisibilityCondition = {
      questId: repairTheInn,
      type: "questCompleted",
    };

    const completed = makeCompletedState();
    const stateBefore = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(entityCondition, stateBefore)).toBe(false);

    planConditionMutations(entityCondition, completed, trackerData);
    const stateAfter = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(entityCondition, stateAfter)).toBe(true);
  });

  it("reveals source detail at its floor threshold before revealing the entity name", () => {
    const { entityCondition, sourceCondition, trackerData } = disclosureThresholds();
    const completed = makeCompletedState();
    const before = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(entityCondition, before)).toBe(false);
    expect(isConditionVisible(sourceCondition, before)).toBe(false);

    completed.mineFloor = 20;
    const reachedFloor = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(entityCondition, reachedFloor)).toBe(false);
    expect(isConditionVisible(sourceCondition, reachedFloor)).toBe(true);
  });

  it("reveals the entity name after completing its quest & retains source detail", () => {
    const { entityCondition, sourceCondition, trackerData } = disclosureThresholds();
    const completed = makeCompletedState({ mineFloor: 20 });
    planConditionMutations(entityCondition, completed, trackerData);
    const finishedQuest = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(entityCondition, finishedQuest)).toBe(true);
    expect(isConditionVisible(sourceCondition, finishedQuest)).toBe(true);
  });

  it("satisfying a quest reveals Villager-gated content", () => {
    const trackerData = makeTrackerData({
      quests: {
        [story]: { [breakingTheFireSeal]: { name: "Breaking the Fire Seal" } },
      },
      villagers: {
        [caldarus]: {
          birthday: { day: 1, season: "spring" },
          visibility: { questId: breakingTheFireSeal, type: "questCompleted" },
        },
      },
    });
    const villagerKnownCondition: VisibilityCondition = {
      type: "villagerKnown",
      villagerId: caldarus,
    };

    const completed = makeCompletedState();
    const stateBefore = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(villagerKnownCondition, stateBefore)).toBe(false);

    planConditionMutations(
      { questId: breakingTheFireSeal, type: "questCompleted" },
      completed,
      trackerData,
    );
    const stateAfter = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(villagerKnownCondition, stateAfter)).toBe(true);
  });

  it("completing a chain quest cascades visibility to gated items", () => {
    const trackerData = makeTrackerData({
      quests: {
        [story]: {
          [firstQuest]: { name: "First" },
          [theSecondQuest]: {
            name: "Second",
            visibility: { questId: firstQuest, type: "questCompleted" },
          },
        },
      },
    });
    const gatedBehindSecond: VisibilityCondition = {
      questId: theSecondQuest,
      type: "questCompleted",
    };

    const completed = makeCompletedState();
    planConditionMutations(gatedBehindSecond, completed, trackerData);
    const state = deriveProgressionState(completed, trackerData, false);

    expect(state.questVisibility[firstQuest]).toBe("completed");
    expect(state.questVisibility[theSecondQuest]).toBe("completed");
    expect(isConditionVisible(gatedBehindSecond, state)).toBe(true);
  });

  it("just-this-item does not cascade quest state", () => {
    const trackerData = makeTrackerData({
      quests: { [story]: { [repairTheInn]: { name: "Repair the Inn" } } },
    });
    const entityCondition: VisibilityCondition = {
      questId: repairTheInn,
      type: "questCompleted",
    };

    const completed = makeCompletedState();
    // "Just this item" means toggling the checkbox without calling planConditionMutations.
    // The quest state should not change.
    const stateBefore = deriveProgressionState(completed, trackerData, false);

    expect(isConditionVisible(entityCondition, stateBefore)).toBe(false);

    // Simulate: user checks item off but doesn't satisfy the condition.
    // The item is now "completed" in the almanac/recipes, but the underlying quest is untouched.
    expect(completed.questStates[repairTheInn]).toBeUndefined();
  });
});
