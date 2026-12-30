import { beforeEach, describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { extractSaveProgress } from "#lib/engine/import-save.js";
import { MAX_HEART_LEVEL, MAX_SKILL_LEVEL, getMaxRenownLevel } from "#lib/engine/progress.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import type { SkillId, VillagerId } from "#lib/types/tracker-data.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

const MAX_MINE_FLOOR = trackerData.mines.biomes.at(-1)?.floors.end ?? 0;

const setUp = async () => {
  // Hand edits wait for a tracking lane; these tests record them straight away.
  await userState.startTrackingByHand();
};

describe("backup format validation", () => {
  beforeEach(setUp);

  it("succeeds with a valid backup", () => {
    const json = userState.exportBackup();

    expect(JSON.parse(json)).toMatchObject({ version: CURRENT_SERIALIZATION_VERSION });

    const result = userState.restoreBackup(json);

    expect(result.ok).toBe(true);
  });

  it("rejects the pre-launch format", () => {
    const data = JSON.parse(userState.exportBackup()) as Record<string, unknown>;
    data.version = "2";
    data.completed = data.progress;
    delete data.progress;

    expect(userState.restoreBackup(JSON.stringify(data))).toStrictEqual({
      error: "invalid-fields",
      ok: false,
    });
  });

  it.each(["not json {{{", '"just a string"', "null"])(
    "rejects malformed backup input %s",
    (json) => {
      expect(userState.restoreBackup(json)).toStrictEqual({ error: "malformed-json", ok: false });
    },
  );

  it("rejects JSON without a version field", () => {
    const result = userState.restoreBackup(JSON.stringify({ progress: {} }));

    expect(result).toStrictEqual({ error: "invalid-fields", ok: false });
  });

  it("refuses a newer build's backup without changing progress", () => {
    userState.setRenown(4);
    const json = userState.exportBackup();
    const data = JSON.parse(json) as Record<string, unknown>;
    data.version = 99;
    (data.progress as Record<string, unknown>).renown = 9;

    const result = userState.restoreBackup(JSON.stringify(data));

    expect(result).toStrictEqual({ error: "newer-version", ok: false });
    expect(userState.exportBackup()).toBe(json);
  });

  it.each([0, -1, 1.5, "1"])("rejects the unreadable version %j", (version) => {
    const data = JSON.parse(userState.exportBackup()) as Record<string, unknown>;
    data.version = version;

    expect(userState.restoreBackup(JSON.stringify(data))).toStrictEqual({
      error: "invalid-fields",
      ok: false,
    });
  });

  it("rejects a backup missing the progress object", () => {
    const result = userState.restoreBackup(JSON.stringify({ version: 1 }));

    expect(result).toStrictEqual({ error: "invalid-fields", ok: false });
  });

  it("rejects a backup with invalid progress structure", () => {
    const result = userState.restoreBackup(
      JSON.stringify({ progress: "not an object", version: 1 }),
    );

    expect(result).toStrictEqual({ error: "invalid-fields", ok: false });
  });

  it("preserves existing state after a failed import", () => {
    const json = userState.exportBackup();
    const original = JSON.parse(json) as Record<string, unknown>;

    const badResult = userState.restoreBackup("not json");

    expect(badResult.ok).toBe(false);

    const afterFail = JSON.parse(userState.exportBackup()) as Record<string, unknown>;

    expect(afterFail).toStrictEqual(original);
  });
});

const malformedBackups: { mutate: (data: Record<string, unknown>) => void; name: string }[] = [
  {
    mutate: (data) => {
      (data.worldState as Record<string, unknown>).season = "monsoon";
    },
    name: "worldState.season",
  },
  {
    mutate: (data) => {
      (data.worldState as Record<string, unknown>).weather = 42;
    },
    name: "worldState.weather",
  },
  {
    mutate: (data) => {
      delete (data.progress as Record<string, unknown>).almanac;
    },
    name: "progress.almanac",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).animalCosmetics = { chicken: "hat" };
    },
    name: "progress.animalCosmetics",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).animals = { chicken: [123] };
    },
    name: "progress.animals",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).cosmetics = "hat";
    },
    name: "progress.cosmetics",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).mineFloor = "deep";
    },
    name: "progress.mineFloor",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).spells = [1];
    },
    name: "progress.spells",
  },
  {
    mutate: (data) => {
      delete (data.progress as Record<string, unknown>).museum;
    },
    name: "progress.museum",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).renown = "max";
    },
    name: "progress.renown",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).skillLevels = { farming: "sixty" };
    },
    name: "progress.skillLevels",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).questStates = { intro: "finished" };
    },
    name: "progress.questStates",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).mineFloor = 1.5;
    },
    name: "progress.mineFloor (fractional)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).mineFloor = -1;
    },
    name: "progress.mineFloor (negative)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).mineFloor = MAX_MINE_FLOOR + 1;
    },
    name: "progress.mineFloor (above maximum)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).heartLevels = { adeline: 3.5 };
    },
    name: "progress.heartLevels (fractional)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).heartLevels = { adeline: -1 };
    },
    name: "progress.heartLevels (negative)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).heartLevels = {
        adeline: 13,
      };
    },
    name: "progress.heartLevels (above the legacy maximum)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).skillLevels = { farming: 3.5 };
    },
    name: "progress.skillLevels (fractional)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).skillLevels = { farming: -1 };
    },
    name: "progress.skillLevels (negative)",
  },
  {
    mutate: (data) => {
      (data.progress as Record<string, unknown>).skillLevels = {
        farming: MAX_SKILL_LEVEL + 1,
      };
    },
    name: "progress.skillLevels (above maximum)",
  },
];

describe("atomic restore validation", () => {
  beforeEach(setUp);

  it.each(malformedBackups)("rejects malformed $name atomically", ({ mutate }) => {
    const original = userState.exportBackup();
    const data = JSON.parse(original) as Record<string, unknown>;
    mutate(data);

    expect(userState.restoreBackup(JSON.stringify(data))).toStrictEqual({
      error: "invalid-fields",
      ok: false,
    });
    expect(userState.exportBackup()).toBe(original);
  });
});

const backupAtNumericLimits = () => {
  const json = userState.exportBackup();
  const data = JSON.parse(json) as Record<string, unknown>;
  const progress = data.progress as Record<string, unknown>;
  progress.mineFloor = MAX_MINE_FLOOR;
  progress.heartLevels = { adeline: MAX_HEART_LEVEL };
  progress.skillLevels = { farming: MAX_SKILL_LEVEL };
  return data;
};

describe("restored progress & numeric limits", () => {
  beforeEach(setUp);

  it("replaces state on successful import", () => {
    const json = userState.exportBackup();
    const data = JSON.parse(json) as Record<string, unknown>;
    const progress = data.progress as Record<string, unknown>;
    progress.renown = 15;

    const result = userState.restoreBackup(JSON.stringify(data));

    expect(result.ok).toBe(true);
    expect(userState.state.progress.renown).toBe(15);
  });

  it("clamps legacy heart levels above the game's maximum", () => {
    const data = JSON.parse(userState.exportBackup()) as Record<string, unknown>;
    (data.progress as Record<string, unknown>).heartLevels = { adeline: 12 };

    expect(userState.restoreBackup(JSON.stringify(data)).ok).toBe(true);
    expect(userState.state.progress.heartLevels["adeline" as VillagerId]).toBe(MAX_HEART_LEVEL);
  });

  it("restores boundary values for every numeric domain", () => {
    const data = backupAtNumericLimits();

    const result = userState.restoreBackup(JSON.stringify(data));

    expect(result.ok).toBe(true);
    expect(userState.state.progress.mineFloor).toBe(MAX_MINE_FLOOR);
    expect(userState.state.progress.heartLevels["adeline" as VillagerId]).toBe(MAX_HEART_LEVEL);
    expect(userState.state.progress.skillLevels["farming" as SkillId]).toBe(MAX_SKILL_LEVEL);
  });
});

describe("dates from an imported save", () => {
  beforeEach(setUp);

  it("keeps the original save date across clock edits and backup restore", async () => {
    await userState.mergeFromSave(
      {},
      { day: { day: 28, season: "winter", weather: "calm", year: 1 } },
    );
    userState.setCalendarDate("spring", 6, 2);
    const backup = userState.exportBackup();

    expect(userState.restoreBackup(backup).ok).toBe(true);
    expect(userState.state.worldState).toStrictEqual({
      day: 6,
      saveDate: { day: 28, season: "winter", year: 1 },
      season: "spring",
      weather: "calm",
      year: 2,
    });
  });

  it("sets the date & weather from the save, and clears the day when the season changes", async () => {
    await userState.mergeFromSave({}, { day: { day: 10, season: "fall", weather: "special" } });

    expect(userState.state.worldState).toStrictEqual({
      day: 10,
      season: "fall",
      weather: "special",
    });

    const backup = JSON.parse(userState.exportBackup()) as Record<string, unknown>;

    expect(backup.worldState).toStrictEqual({
      day: 10,
      season: "fall",
      weather: "special",
    });

    userState.setSeason("winter");

    expect(userState.state.worldState).toStrictEqual({ season: "winter", weather: "calm" });
  });

  it("keeps the current weather when the save's is unreadable", async () => {
    userState.setWeather("inclement");
    await userState.mergeFromSave({}, { day: { season: "summer", weather: undefined } });

    expect(userState.state.worldState).toStrictEqual({ season: "summer", weather: "inclement" });
  });

  it("leaves the day alone when the import carries none", async () => {
    userState.setSeason("summer");
    await userState.mergeFromSave({});

    expect(userState.state.worldState.season).toBe("summer");
  });
});

const seedHigherProgress = () => {
  userState.setHeartLevel("adeline" as VillagerId, 8);
  userState.setSkillLevel("farming" as SkillId, 30);
  userState.setRenown(5);
  userState.setMineFloor(20);
};

describe("numeric limits during save import", () => {
  beforeEach(setUp);

  it("never installs out-of-domain levels from a native save", async () => {
    const { completed, warnings } = extractSaveProgress({
      gamedata: {
        maximum_mines_level: 9999,
        t2_world_facts: { adeline_heart_level: 99, farming_level: 999, renown: 9999 },
      },
    });
    await userState.mergeFromSave(completed);

    expect(userState.state.progress.mineFloor).toBe(MAX_MINE_FLOOR);
    expect(userState.state.progress.heartLevels["adeline" as VillagerId]).toBe(MAX_HEART_LEVEL);
    expect(userState.state.progress.skillLevels["farming" as SkillId]).toBe(MAX_SKILL_LEVEL);
    expect(userState.state.progress.renown).toBe(getMaxRenownLevel());
    expect(warnings).toHaveLength(3);
  });

  it("clamps levels handed directly to the merge", async () => {
    await userState.mergeFromSave({
      heartLevels: { adeline: 10.7 } as never,
      mineFloor: 9999,
      renown: Number.POSITIVE_INFINITY,
      skillLevels: { farming: -5 } as never,
    });

    expect(userState.state.progress.mineFloor).toBe(MAX_MINE_FLOOR);
    expect(userState.state.progress.renown).toBe(0);
    expect(userState.state.progress.skillLevels["farming" as SkillId]).toBeUndefined();
    expect(userState.state.progress.heartLevels["adeline" as VillagerId]).toBe(10);
  });

  it("preserves higher existing progress across an additive import", async () => {
    seedHigherProgress();

    const { completed } = extractSaveProgress({
      gamedata: {
        maximum_mines_level: 10,
        t2_world_facts: { adeline_heart_level: 3, farming_level: 10, renown: 2 },
      },
    });
    const outcome = await userState.mergeFromSave(completed);
    const applied = requireKind(outcome, "applied");
    const { counts } = applied.result;

    expect(userState.state.progress.heartLevels["adeline" as VillagerId]).toBe(8);
    expect(userState.state.progress.skillLevels["farming" as SkillId]).toBe(30);
    expect({
      mineFloor: userState.state.progress.mineFloor,
      renown: userState.state.progress.renown,
    }).toStrictEqual({
      mineFloor: 20,
      renown: 5,
    });
    expect({
      heartLevels: counts.heartLevels,
      mineFloor: counts.mineFloor,
      renown: counts.renown,
      skillLevels: counts.skillLevels,
    }).toStrictEqual({
      heartLevels: 0,
      mineFloor: 0,
      renown: 0,
      skillLevels: 0,
    });
  });
});
