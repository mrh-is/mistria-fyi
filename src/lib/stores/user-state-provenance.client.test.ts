import { beforeEach, describe, expect, it } from "vitest";

import { resolutionHolds } from "#lib/engine/provenance.js";
import type { FactProvenance } from "#lib/engine/provenance.js";
import type { SerializedState } from "#lib/stores/progress-storage/schemas.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { QuestCompletion } from "#lib/stores/user-state.svelte.js";
import type { ItemId, PerkId, QuestId, RecipeId, VillagerId } from "#lib/types/tracker-data.js";

const TURNIP = "turnip" as ItemId;
const POTATO = "potato" as ItemId;
const ONE_REWARD_QUEST = "bell_berry_bakewell_tart_challenge" as QuestId;
const ONE_REWARD_RECIPE = "kitchen_herb_planter" as RecipeId;

/** Completes a quest step, which must not wait for a tracking lane. */
const completeQuest = (id: QuestId): QuestCompletion => {
  const completion = userState.completeQuestWithRecipes(id);
  if (!completion) {
    throw new Error("The quest edit waited for a tracking lane");
  }
  return completion;
};

const restoreWithUnknownProvenance = (
  fields: Partial<Pick<SerializedState["progress"], "almanac" | "questStates" | "renown">>,
  keys: string[],
  playtime?: number,
): void => {
  const provenance: Record<string, FactProvenance> = Object.fromEntries(
    keys.map((key) => [key, { playtime, source: "unknown" }]),
  );
  const backup = JSON.parse(userState.exportBackup()) as SerializedState;
  const json = JSON.stringify({
    ...backup,
    progress: { ...backup.progress, ...fields, lastSavePlaytime: playtime, provenance },
  });

  expect(userState.restoreBackup(json)).toStrictEqual({ ok: true });
};

const setUp = async () => {
  // Hand edits wait for a tracking lane; these tests record them straight away.
  await userState.startTrackingByHand();
};

const importSavesWithAndWithoutPlaytime = async () => {
  await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 100 });
  await userState.mergeFromSave({ renown: 4 });
};

describe("provenance from edits & saves", () => {
  beforeEach(setUp);

  it("records a manual tick & untick, with no playtime before any save", async () => {
    userState.toggleAlmanacItem(TURNIP);

    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({ source: "manual" });

    await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 3600 });
    userState.toggleAlmanacItem(TURNIP);

    expect(userState.state.progress.almanac.has(TURNIP)).toBe(false);
    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({
      playtime: 3600,
      source: "manual",
    });
  });

  it("records a save's facts with its playtime, which later edits are stamped with", async () => {
    await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 3600 });
    userState.setRenown(3);

    expect(userState.lastSavePlaytime).toBe(3600);
    expect(userState.provenanceOf("mineFloor")).toStrictEqual({ playtime: 3600, source: "save" });
    expect(userState.provenanceOf("renown")).toStrictEqual({ playtime: 3600, source: "manual" });
  });

  it("records only the facts a save changes", async () => {
    userState.toggleAlmanacItem(TURNIP);

    await userState.mergeFromSave({ almanac: new Set([POTATO, TURNIP]) }, { playtime: 60 });

    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({ source: "manual" });
    expect(userState.provenanceOf("almanac/potato")).toStrictEqual({
      playtime: 60,
      source: "save",
    });
  });

  it("restores unknown provenance & the last save's playtime from a backup", () => {
    restoreWithUnknownProvenance({ renown: 4 }, ["renown"], 100);

    expect(userState.provenanceOf("renown")).toStrictEqual({ playtime: 100, source: "unknown" });
    expect(userState.lastSavePlaytime).toBe(100);
  });

  it("records a save without a readable playtime unstamped, leaving the last one in place", async () => {
    await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 100 });

    await userState.mergeFromSave({ renown: 4 });

    expect(userState.provenanceOf("renown")).toStrictEqual({ source: "save" });
    expect(userState.lastSavePlaytime).toBe(100);
  });

  it("stamps no playtime on edits after a save whose playtime couldn't be read", async () => {
    await importSavesWithAndWithoutPlaytime();
    userState.toggleAlmanacItem(TURNIP);

    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({ source: "manual" });

    // The unordered state survives the stored format.
    expect(userState.restoreBackup(userState.exportBackup())).toStrictEqual({ ok: true });

    userState.toggleAlmanacItem(POTATO);

    expect(userState.provenanceOf("almanac/potato")).toStrictEqual({ source: "manual" });
    expect(userState.lastSavePlaytime).toBe(100);

    await userState.mergeFromSave({ mineFloor: 11 }, { playtime: 110 });
    userState.setRenown(5);

    expect(userState.provenanceOf("renown")).toStrictEqual({ playtime: 110, source: "manual" });
  });
});

const undoRewardAfterImport = async (completion: ReturnType<typeof completeQuest>) => {
  userState.setRenown(1);
  await userState.mergeFromSave({ mineFloor: 1 }, { playtime: 5 });
  userState.undoQuestWithRecipes(ONE_REWARD_QUEST, completion);
};

describe("relationship & quest provenance", () => {
  beforeEach(setUp);

  it("records the relationship set by hand as manual & its marriage cascade as inferred", () => {
    const balor = "balor" as VillagerId;
    userState.setVillagerRelationship(balor, "romantic");
    userState.setChildChoice("yes");

    userState.setVillagerRelationship("adeline" as VillagerId, "married");

    expect(userState.provenanceOf("villagerRelationships/adeline")?.source).toBe("manual");
    expect(userState.state.progress.villagerRelationships[balor]).toBe("platonic");
    expect(userState.provenanceOf("villagerRelationships/balor")?.source).toBe("inferred");
    expect(userState.state.progress.childChoice).toBe("undeclared");
    expect(userState.provenanceOf("childChoice")?.source).toBe("inferred");
  });

  it("records a quest as manual & the recipe rewards it adds or takes back as inferred", async () => {
    completeQuest(ONE_REWARD_QUEST);
    const completion = completeQuest(ONE_REWARD_QUEST);

    expect(completion.newlyAdded).toStrictEqual([ONE_REWARD_RECIPE]);
    expect({
      quest: userState.provenanceOf(`questStates/${ONE_REWARD_QUEST}`)?.source,
      recipe: userState.provenanceOf(`almanacRecipes/${ONE_REWARD_RECIPE}`)?.source,
    }).toStrictEqual({ quest: "manual", recipe: "inferred" });

    await undoRewardAfterImport(completion);

    expect(userState.state.progress.almanacRecipes.has(ONE_REWARD_RECIPE)).toBe(false);
    expect(userState.provenanceOf(`questStates/${ONE_REWARD_QUEST}`)).toStrictEqual({
      playtime: 5,
      source: "manual",
    });
    expect(userState.provenanceOf(`almanacRecipes/${ONE_REWARD_RECIPE}`)).toStrictEqual({
      playtime: 5,
      source: "inferred",
    });
  });

  it("keeps a quest's obtained moment's source when another source finishes it", async () => {
    const key = `questStates/${ONE_REWARD_QUEST}`;
    await userState.mergeFromSave(
      { questStates: { [ONE_REWARD_QUEST]: "obtained" } },
      { playtime: 5 },
    );

    expect(userState.provenanceOf(key)).toStrictEqual({ playtime: 5, source: "save" });

    const completion = completeQuest(ONE_REWARD_QUEST);

    expect(userState.provenanceOf(key)).toStrictEqual({
      obtainedSource: "save",
      playtime: 5,
      source: "manual",
    });

    // Undoing the finish is a manual edit, so the slash is the player's now.
    userState.undoQuestWithRecipes(ONE_REWARD_QUEST, completion);

    expect(userState.provenanceOf(key)).toStrictEqual({ playtime: 5, source: "manual" });
  });

  it("records no obtained source when one source obtains & finishes a quest", () => {
    completeQuest(ONE_REWARD_QUEST);
    completeQuest(ONE_REWARD_QUEST);

    expect(userState.provenanceOf(`questStates/${ONE_REWARD_QUEST}`)).toStrictEqual({
      source: "manual",
    });
  });
});

describe("provenance when saves agree", () => {
  beforeEach(setUp);

  it("promotes an unknown fact a save agrees with, stamped with its playtime", async () => {
    restoreWithUnknownProvenance({ almanac: [TURNIP, POTATO] }, [
      "almanac/turnip",
      "almanac/potato",
    ]);

    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({ source: "unknown" });

    await userState.mergeFromSave({ almanac: new Set([TURNIP]) }, { playtime: 5 });

    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({ playtime: 5, source: "save" });
    expect(userState.provenanceOf("almanac/potato")).toStrictEqual({ source: "unknown" });
  });

  it("promotes an inferred fact a save agrees with", async () => {
    const recipe = `almanacRecipes/${ONE_REWARD_RECIPE}`;
    completeQuest(ONE_REWARD_QUEST);
    completeQuest(ONE_REWARD_QUEST);

    expect(userState.provenanceOf(recipe)?.source).toBe("inferred");

    await userState.mergeFromSave(
      { almanacRecipes: new Set([ONE_REWARD_RECIPE]) },
      { playtime: 5 },
    );

    expect(userState.provenanceOf(recipe)).toStrictEqual({ playtime: 5, source: "save" });
  });

  it("stamps a guessed slash under a pen X when a save agrees with the finish", async () => {
    const key = `questStates/${ONE_REWARD_QUEST}`;
    restoreWithUnknownProvenance({ questStates: { [ONE_REWARD_QUEST]: "obtained" } }, [key]);
    completeQuest(ONE_REWARD_QUEST);

    expect(userState.provenanceOf(key)).toStrictEqual({
      obtainedSource: "unknown",
      source: "manual",
    });

    await userState.mergeFromSave(
      { questStates: { [ONE_REWARD_QUEST]: "completed" } },
      { playtime: 5 },
    );

    expect(userState.provenanceOf(key)).toStrictEqual({ obtainedSource: "save", source: "manual" });
  });

  it("keeps a pen slash under a save's finish through later saves", async () => {
    const key = `questStates/${ONE_REWARD_QUEST}`;
    const completed = { questStates: { [ONE_REWARD_QUEST]: "completed" as const } };
    userState.setQuestState(ONE_REWARD_QUEST, "obtained");

    await userState.mergeFromSave(completed, { playtime: 5 });
    await userState.mergeFromSave(completed, { playtime: 6 });

    expect(userState.provenanceOf(key)).toStrictEqual({
      obtainedSource: "manual",
      playtime: 5,
      source: "save",
    });
  });

  it("replaces a guessed slash when a save finishes the quest", async () => {
    const key = `questStates/${ONE_REWARD_QUEST}`;
    restoreWithUnknownProvenance({ questStates: { [ONE_REWARD_QUEST]: "obtained" } }, [key]);

    await userState.mergeFromSave(
      { questStates: { [ONE_REWARD_QUEST]: "completed" } },
      { playtime: 5 },
    );

    expect(userState.provenanceOf(key)).toStrictEqual({ playtime: 5, source: "save" });
  });
});

describe("manual & inferred provenance", () => {
  beforeEach(setUp);

  it("doesn't promote a fact the save reports differently", async () => {
    const key = `questStates/${ONE_REWARD_QUEST}`;
    restoreWithUnknownProvenance({ questStates: { [ONE_REWARD_QUEST]: "completed" } }, [key]);

    await userState.mergeFromSave(
      { questStates: { [ONE_REWARD_QUEST]: "obtained" } },
      { playtime: 5 },
    );

    expect(userState.provenanceOf(key)).toStrictEqual({ source: "unknown" });
  });

  it("leaves a manual fact manual when a save agrees with it", async () => {
    userState.toggleAlmanacItem(TURNIP);
    await userState.mergeFromSave({ almanac: new Set([TURNIP]) }, { playtime: 5 });

    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({ source: "manual" });
  });

  it("records default unlocks & changes marked as inferred", () => {
    userState.markDefaultUnlocksComplete();
    const [defaultRecipe] = userState.state.progress.almanacRecipes;

    expect(defaultRecipe).toBeDefined();
    expect(userState.provenanceOf(`almanacRecipes/${defaultRecipe}`)?.source).toBe("inferred");

    userState.recordInferred(() => {
      userState.setMineFloor(12);
      userState.togglePerk("museum_quality_one" as PerkId);
    });

    expect(userState.provenanceOf("mineFloor")?.source).toBe("inferred");
    expect(userState.provenanceOf("unlockedPerks/museum_quality_one")?.source).toBe("inferred");
  });

  it("records nothing for an edit that changes nothing", () => {
    userState.setReachedSeason("spring");
    userState.setRenown(0);

    expect(userState.provenanceOf("reachedSeason")).toBeUndefined();
    expect(userState.provenanceOf("renown")).toBeUndefined();
  });
});

describe("resolutions", () => {
  beforeEach(setUp);

  it("holds “keep mine” until a manual edit of that fact clears it", () => {
    userState.keepMine("heartLevels/balor", 6);

    userState.setHeartLevel("celine" as VillagerId, 2);

    expect(resolutionHolds(userState.resolutionOf("heartLevels/balor"), 6)).toBe(true);
    expect(resolutionHolds(userState.resolutionOf("heartLevels/balor"), 7)).toBe(false);

    userState.setHeartLevel("balor" as VillagerId, 3);

    expect(userState.resolutionOf("heartLevels/balor")).toBeUndefined();
  });

  it("isn't cleared by an inferred or save change to the fact", async () => {
    userState.keepMine("renown", 9);

    userState.recordInferred(() => {
      userState.setRenown(4);
    });
    await userState.mergeFromSave({ renown: 5 }, { playtime: 10 });

    expect(userState.resolutionOf("renown")).toStrictEqual({ saveValue: 9 });
  });
});

const exportBackupWithHistory = async () => {
  await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 7200.5 });
  userState.toggleAlmanacItem(TURNIP);
  userState.toggleAlmanacItem(TURNIP);
  userState.keepMine("mineFloor", 12);
  const json = userState.exportBackup();
  return json;
};

describe("history in backups", () => {
  beforeEach(setUp);

  it("exports provenance, unticks, resolutions, & the last save's playtime", async () => {
    const json = await exportBackupWithHistory();

    expect(JSON.parse(json)).toMatchObject({
      progress: {
        lastSavePlaytime: 7200.5,
        provenance: {
          "almanac/turnip": { playtime: 7200.5, source: "manual" },
          mineFloor: { playtime: 7200.5, source: "save" },
        },
        resolutions: { mineFloor: { saveValue: 12 } },
      },
    });
  });

  it("restores the saved history & exports it unchanged", async () => {
    const json = await exportBackupWithHistory();
    userState.resetAll();

    expect(userState.restoreBackup(json)).toStrictEqual({ ok: true });

    expect(userState.exportBackup()).toBe(json);
    expect(userState.provenanceOf("almanac/turnip")).toStrictEqual({
      playtime: 7200.5,
      source: "manual",
    });
    expect(userState.resolutionOf("mineFloor")).toStrictEqual({ saveValue: 12 });
    expect(userState.lastSavePlaytime).toBe(7200.5);
  });

  it("replaces history on restore", async () => {
    userState.setRenown(2);
    const backup = userState.exportBackup();
    userState.resetAll();
    await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    userState.keepMine("mineFloor", 12);

    expect(userState.restoreBackup(backup)).toStrictEqual({ ok: true });

    expect(userState.provenanceOf("renown")).toStrictEqual({ source: "manual" });
    expect(userState.provenanceOf("mineFloor")).toBeUndefined();
    expect(userState.resolutionOf("mineFloor")).toBeUndefined();
    expect(userState.lastSavePlaytime).toBeUndefined();
  });

  it.each(["resetAll", "resetProgress"] as const)("is cleared by %s", async (reset) => {
    await userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    userState.keepMine("mineFloor", 12);

    userState[reset]();

    expect(userState.provenanceOf("mineFloor")).toBeUndefined();
    expect(userState.resolutionOf("mineFloor")).toBeUndefined();
    expect(userState.lastSavePlaytime).toBeUndefined();
    expect(JSON.parse(userState.exportBackup())).toMatchObject({
      progress: { provenance: {}, resolutions: {} },
    });
  });
});
