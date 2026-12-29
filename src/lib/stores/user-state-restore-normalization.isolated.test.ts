import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { MAX_HEART_LEVEL, MAX_SKILL_LEVEL, getMaxMineFloor } from "#lib/engine/progress.js";
import { PREFERENCES_STORAGE_KEY, PROGRESS_STORAGE_KEY } from "#lib/stores/storage-keys.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { recordEntries, recordKeys } from "#lib/utils/record.js";

const UNKNOWN_ID = "removed_from_tracker_data";

const firstAnimalEntry = (): {
  animalId: string;
  cosmeticId: string;
  variantId: string;
} => {
  for (const [animalId, animal] of recordEntries(trackerData.animals)) {
    const [cosmeticId] = recordKeys(animal.cosmetics);
    const [variantId] = animal.variantTiers.flatMap(recordKeys);
    if (cosmeticId && variantId) {
      return { animalId, cosmeticId, variantId };
    }
  }
  throw new Error("tracker data must contain an animal with cosmetics and variants");
};

const firstMuseumItemId = (): string => {
  for (const wing of Object.values(trackerData.museum)) {
    for (const set of Object.values(wing.sets)) {
      const [id] = set.items;
      if (id) {
        return id;
      }
    }
  }
  throw new Error("tracker data must contain a museum item");
};

const firstPerkId = (): string => {
  for (const skill of Object.values(trackerData.skills)) {
    for (const tier of skill.perkTiers) {
      const [id] = Object.keys(tier);
      if (id) {
        return id;
      }
    }
  }
  throw new Error("tracker data must contain a perk");
};

const firstQuestId = (): string => {
  for (const quests of Object.values(trackerData.quests)) {
    const [id] = Object.keys(quests);
    if (id) {
      return id;
    }
  }
  throw new Error("tracker data must contain a quest");
};

const secondQuestId = (): string => {
  const [, id] = Object.values(trackerData.quests).flatMap((quests) => Object.keys(quests));
  if (id) {
    return id;
  }
  throw new Error("tracker data must contain at least two quests");
};

const known = {
  almanac: Object.values(trackerData.almanac)[0].items[0].itemIds[0],
  almanacRecipe: recordKeys(trackerData.recipes)[0],
  cosmetic: recordKeys(trackerData.cosmetics)[0],
  date: recordKeys(trackerData.dates)[0],
  mountAppearance: recordKeys(trackerData.mount.appearances)[0],
  museum: firstMuseumItemId(),
  perk: firstPerkId(),
  petCosmetic: recordKeys(trackerData.pets.cosmetics)[0],
  petSkin: recordKeys(trackerData.pets.skins)[0],
  quest: firstQuestId(),
  questWithInvalidState: secondQuestId(),
  skill: recordKeys(trackerData.skills)[0],
  skillWithInvalidLevel: recordKeys(trackerData.skills)[1],
  spell: recordKeys(trackerData.mines.spells)[0],
  villager: recordKeys(trackerData.villagers)[0],
  villagerWithInvalidData: recordKeys(trackerData.villagers)[1],
};
const knownAnimal = firstAnimalEntry();

const setUp = () => {
  vi.resetModules();
};

const buildStoredState = (
  options: { invalidDomains?: boolean; malformedNumericScalars?: boolean } = {},
): string => {
  const invalidDomains = options.invalidDomains ?? false;
  const malformedNumericScalars = options.malformedNumericScalars ?? false;
  let mineFloor: null | number = 0;
  if (malformedNumericScalars) {
    mineFloor = null;
  } else if (invalidDomains) {
    mineFloor = getMaxMineFloor() + 50;
  }
  return JSON.stringify({
    progress: {
      almanac: [known.almanac, UNKNOWN_ID],
      almanacRecipes: [known.almanacRecipe, UNKNOWN_ID],
      animalCosmetics: {
        [knownAnimal.animalId]: [knownAnimal.cosmeticId, UNKNOWN_ID],
        [UNKNOWN_ID]: [knownAnimal.cosmeticId],
      },
      animals: {
        [knownAnimal.animalId]: [knownAnimal.variantId, UNKNOWN_ID],
        [UNKNOWN_ID]: [knownAnimal.variantId],
      },
      childChoice: invalidDomains ? "maybe" : "undeclared",
      cosmetics: [known.cosmetic, UNKNOWN_ID],
      dates: [known.date, UNKNOWN_ID],
      heartLevels: {
        [known.villager]: invalidDomains ? MAX_HEART_LEVEL + 50 : 1,
        ...(invalidDomains ? { [known.villagerWithInvalidData]: "twelve" } : {}),
        [UNKNOWN_ID]: 10,
      },
      mineFloor,
      mountAppearances: [known.mountAppearance, UNKNOWN_ID],
      museum: [known.museum, UNKNOWN_ID],
      petCosmetics: [known.petCosmetic, UNKNOWN_ID],
      petSkins: [known.petSkin, UNKNOWN_ID],
      questStates: {
        [known.quest]: "completed",
        ...(invalidDomains ? { [known.questWithInvalidState]: "finished" } : {}),
        [UNKNOWN_ID]: "completed",
      },
      reachedSeason: invalidDomains ? "monsoon" : "spring",
      renown: malformedNumericScalars ? "max" : 0,
      skillLevels: {
        [known.skill]: invalidDomains ? MAX_SKILL_LEVEL + 50 : 1,
        ...(invalidDomains ? { [known.skillWithInvalidLevel]: "sixty" } : {}),
        [UNKNOWN_ID]: 10,
      },
      spells: [known.spell, UNKNOWN_ID],
      unlockedPerks: [known.perk, UNKNOWN_ID],
      villagerRelationships: {
        [known.villager]: "romantic",
        ...(invalidDomains ? { [known.villagerWithInvalidData]: "enemy" } : {}),
        [UNKNOWN_ID]: "romantic",
      },
    },
    version: 1,
    worldState: {
      season: invalidDomains ? "monsoon" : "spring",
      weather: invalidDomains ? "removed_weather" : "calm",
    },
  });
};

/**
 * Unknown IDs stay out of progress, so counts ignore them, but are written back so a renamed or
 * newer ID survives until a migration or a newer build claims it.
 */
const expectUnknownIdsRetained = (store: {
  exportBackup: () => string;
  state: { progress: DeepReadonly<ProgressState> };
}): void => {
  expectUnknownIdsOutOfProgress(store.state.progress);
  const written = JSON.parse(store.exportBackup()) as {
    progress: Record<string, Record<string, unknown> | unknown[]>;
  };
  for (const field of [
    "almanac",
    "almanacRecipes",
    "cosmetics",
    "mountAppearances",
    "museum",
    "petCosmetics",
    "petSkins",
    "spells",
    "unlockedPerks",
  ]) {
    expect([field, written.progress[field]]).toStrictEqual([
      field,
      expect.arrayContaining([UNKNOWN_ID]),
    ]);
  }
  for (const field of [
    "animalCosmetics",
    "animals",
    "heartLevels",
    "questStates",
    "skillLevels",
    "villagerRelationships",
  ]) {
    expect([field, Object.keys(written.progress[field] ?? {})]).toStrictEqual([
      field,
      expect.arrayContaining([UNKNOWN_ID]),
    ]);
  }

  expect(written.progress.animals).toHaveProperty(
    [knownAnimal.animalId],
    expect.arrayContaining([UNKNOWN_ID]),
  );
  expect(written.progress.animalCosmetics).toHaveProperty(
    [knownAnimal.animalId],
    expect.arrayContaining([UNKNOWN_ID]),
  );
};

const ID_SET_FIELDS = [
  "almanac",
  "almanacRecipes",
  "cosmetics",
  "spells",
  "museum",
  "petCosmetics",
  "petSkins",
  "mountAppearances",
  "unlockedPerks",
] as const;

const ID_RECORD_FIELDS = [
  "questStates",
  "skillLevels",
  "heartLevels",
  "villagerRelationships",
] as const;

const expectUnknownIdsOutOfProgress = (completed: DeepReadonly<ProgressState>): void => {
  expect(
    ID_SET_FIELDS.filter((field) => (completed[field] as ReadonlySet<unknown>).has(UNKNOWN_ID)),
  ).toStrictEqual([]);

  expect(completed.animals).not.toHaveProperty(UNKNOWN_ID);
  expect(completed.animalCosmetics).not.toHaveProperty(UNKNOWN_ID);
  expect((completed.animals as Record<string, Set<unknown>>)[knownAnimal.animalId]).not.toContain(
    UNKNOWN_ID,
  );
  expect(
    (completed.animalCosmetics as Record<string, Set<unknown>>)[knownAnimal.animalId],
  ).not.toContain(UNKNOWN_ID);

  expect(
    ID_RECORD_FIELDS.filter((field) => Object.hasOwn(completed[field], UNKNOWN_ID)),
  ).toStrictEqual([]);
};

const makeStorage = (json: string): Storage => memoryStorage({ [PROGRESS_STORAGE_KEY]: json });

const tearDown = () => {
  vi.unstubAllGlobals();
  vi.resetModules();
};

const preferenceStorage = (stored: string | undefined) =>
  memoryStorage(stored === undefined ? {} : { [PREFERENCES_STORAGE_KEY]: stored });

const loadOutOfRangeProgress = async () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", makeStorage(buildStoredState({ invalidDomains: true })));
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
  return userState;
};

describe("stored preferences", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([
    [undefined, "category"],
    ["invalid", "category"],
    ["category", "category"],
    ["source", "source"],
  ])(
    "loads grouping %s without changing progress",
    async (everythingGrouping, expectedGrouping) => {
      vi.stubGlobal("window", {});
      vi.stubGlobal(
        "localStorage",
        memoryStorage({ [PREFERENCES_STORAGE_KEY]: JSON.stringify({ everythingGrouping }) }),
      );
      const { userState } = await import("#lib/stores/user-state.svelte.js");
      userState.loadFromStorage();

      expect(userState.state.everythingGrouping).toBe(expectedGrouping);
      expect(userState.state.progress.mineFloor).toBe(0);
    },
  );

  it.each([
    ["missing", undefined, false],
    ["malformed", "not json", false],
    ["retired windows", '{"availabilityWindows":["later"],"showSpoilers":true}', true],
  ] as const)("reads %s values field by field", async (_label, stored, showSpoilers) => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", preferenceStorage(stored));

    const { userState } = await import("#lib/stores/user-state.svelte.js");
    userState.loadFromStorage();

    expect(userState.persistenceFailed).toBe(false);
    expect(userState.state).not.toHaveProperty("availabilityWindows");
    expect(userState.state.showSpoilers).toBe(showSpoilers);
  });
});

describe("persisted-state normalization", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("repairs invalid world & progress values during hydration", async () => {
    const userState = await loadOutOfRangeProgress();

    expect(userState.persistenceFailed).toBe(false);
    expect(userState.state.worldState).toStrictEqual({ season: "spring", weather: "calm" });
    expect({
      childChoice: userState.state.progress.childChoice,
      reachedSeason: userState.state.progress.reachedSeason,
    }).toStrictEqual({ childChoice: "undeclared", reachedSeason: "spring" });
  });

  it("clamps numeric progress to current domain limits", async () => {
    const {
      state: { progress },
    } = await loadOutOfRangeProgress();

    expect(progress.mineFloor).toBe(getMaxMineFloor());
    expect(progress.skillLevels[known.skill]).toBe(MAX_SKILL_LEVEL);
    expect(progress.heartLevels[known.villager]).toBe(MAX_HEART_LEVEL);
  });

  it("drops invalid known records & keeps unknown IDs in the backup", async () => {
    const userState = await loadOutOfRangeProgress();
    const { progress } = userState.state;

    expect(progress.questStates).not.toHaveProperty(known.questWithInvalidState);
    expect(progress.skillLevels).not.toHaveProperty(known.skillWithInvalidLevel);
    expect(progress.heartLevels).not.toHaveProperty(known.villagerWithInvalidData);
    expect(progress.villagerRelationships).not.toHaveProperty(known.villagerWithInvalidData);

    expectUnknownIdsRetained(userState);
  });

  it("keeps IDs removed from tracker data out of progress but in a restored backup", async () => {
    const { userState } = await import("#lib/stores/user-state.svelte.js");

    expect(userState.restoreBackup(buildStoredState())).toStrictEqual({ ok: true });

    expectUnknownIdsRetained(userState);

    expect(userState.state.progress.almanac).toContain(known.almanac);
    expect((userState.state.progress.questStates as Record<string, string>)[known.quest]).toBe(
      "completed",
    );
  });

  it("defaults malformed local numeric scalars without discarding unrelated progress", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", makeStorage(buildStoredState({ malformedNumericScalars: true })));

    const { userState } = await import("#lib/stores/user-state.svelte.js");
    userState.loadFromStorage();

    expect(userState.persistenceFailed).toBe(false);
    expect(userState.state.progress.mineFloor).toBe(0);
    expect(userState.state.progress.renown).toBe(0);
    expect(userState.state.progress.almanac).toContain(known.almanac);
    expect((userState.state.progress.questStates as Record<string, string>)[known.quest]).toBe(
      "completed",
    );
  });
});
