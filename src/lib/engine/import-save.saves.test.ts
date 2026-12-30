import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import type { ItemId, Season, Source, VillagerId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { mutableCopy } from "#lib/utils/mutable.js";
import { recordEntries, recordValues } from "#lib/utils/record.js";

import { isSourceDoable } from "./availability.js";
import { extractSave, extractSaveProgress } from "./import-save.js";
import type { SaveBundle } from "./import-save.js";
import { SAVE_OBSERVATIONS } from "./import-save.observations.js";
import type { GameObservation } from "./import-save.observations.js";
import type { SaveExtraction } from "./import-save/extraction.js";
import { parseSavArchive } from "./parse-sav.js";
import { createProgressContext } from "./progress.js";
import { readSaveIdentity } from "./save-identity.js";
import { applySyncBundle } from "./sync-apply.js";
import type { SyncState } from "./sync-apply/contract.js";
import { deriveProgressionState } from "./visibility.js";
import { applySaveDay } from "./world-state.js";

// Real saves for the committed tracker data’s game version, never committed. Locally they come from
// the local game files; CI fetches them from private storage (`pnpm run saves:fetch`).
const INPUT_DIR = fileURLToPath(new URL("../../../pipeline/input", import.meta.url));
const SAVE_DIR = path.join(INPUT_DIR, `v${trackerData.version}`, "save");
const SAVE_FILES = readdirSync(SAVE_DIR).filter((name) => name.endsWith(".sav"));
/** Fields a save never fully determines (see `PARTIAL_FIELDS` in `import-save.ts`). */
const PARTIAL_KEYS = new Set(["childChoice"]);

const parsedSaves = new Map<string, Promise<SaveBundle>>();

/** Parses each save once per run; tests share the bundle, so they clone it before changing it. */
const readSave = async (name: string, version = trackerData.version): Promise<SaveBundle> => {
  const file = path.join(INPUT_DIR, `v${version}`, "save", name);
  let bundle = parsedSaves.get(file);
  if (!bundle) {
    bundle = parseSavArchive(new File([readFileSync(file)], name));
    parsedSaves.set(file, bundle);
  }
  return bundle;
};

const confirmedValue = <Value>(observation: GameObservation<Value>): Value => {
  if (observation.status !== "confirmed") {
    throw new Error("Game observation is still pending");
  }

  expect(observation.source.observer.trim()).not.toBe("");
  expect(observation.source.observedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  expect(observation.source.evidence.trim()).not.toBe("");

  return observation.value;
};

const museumItemIds = (): Set<string> =>
  new Set<string>(
    recordValues(trackerData.museum).flatMap(({ sets }) =>
      recordValues(sets).flatMap(({ items }) => items),
    ),
  );

const expectKnownMuseumItems = (ids: string[]): void => {
  const knownItems = museumItemIds();
  for (const id of ids) {
    expect(knownItems).toContain(id);
  }
};

const spouseIds = (
  relationships: SaveExtraction["fields"]["villagerRelationships"]["value"],
): string[] =>
  Object.entries(relationships ?? {})
    .filter(([, status]) => status === "married")
    .map(([id]) => id);

const expectedSpouseIds = (spouse: null | string): string[] => (spouse === null ? [] : [spouse]);

describe.each(SAVE_OBSERVATIONS)(
  "independent game observations: v$gameVersion/$file",
  (fixture) => {
    let bundle: SaveBundle;

    beforeEach(async () => {
      bundle = await readSave(fixture.file, fixture.gameVersion);
    });

    it("matches the exact private snapshot & writing game version", () => {
      const file = path.join(INPUT_DIR, `v${fixture.gameVersion}`, "save", fixture.file);

      expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(fixture.sha256);

      const [major, minor, patch] = fixture.gameVersion.split(".").map(Number);

      expect(bundle.info?.version).toMatchObject({ major, minor, patch });
    });

    it.skipIf(fixture.mineFloor.status === "pending")(
      "matches the player’s confirmed mine floor",
      () => {
        const observed = confirmedValue(fixture.mineFloor);
        const { mineFloor } = extractSave(bundle).fields;

        expect(mineFloor.completeness).toBe("complete");
        expect(mineFloor.value).toBe(observed);
      },
    );

    it.skipIf(fixture.museum.status === "pending")(
      "matches the player’s confirmed museum donations",
      () => {
        const { donated, notDonated } = confirmedValue(fixture.museum);

        expect(donated.length + notDonated.length).toBeGreaterThan(0);

        expectKnownMuseumItems([...donated, ...notDonated]);
        const { museum } = extractSave(bundle).fields;

        expect(museum.completeness).toBe("complete");

        for (const id of donated) {
          expect(museum.value).toContain(id);
        }
        for (const id of notDonated) {
          expect(museum.value).not.toContain(id);
        }
      },
    );

    it.skipIf(fixture.spouse.status === "pending")("matches the player’s confirmed spouse", () => {
      const observed = confirmedValue(fixture.spouse);
      const { villagerRelationships } = extractSave(bundle).fields;

      expect(villagerRelationships.completeness).toBe("complete");

      expect(spouseIds(villagerRelationships.value)).toStrictEqual(expectedSpouseIds(observed));
    });
  },
);

/** A deep copy of `bundle` with `edit` applied, so each case starts from the real save. */
const mutated = (bundle: SaveBundle, edit: (copy: Mutable<SaveBundle>) => void): SaveBundle => {
  const copy = mutableCopy(bundle);
  edit(copy);
  return copy;
};

const unrecognized = (extraction: SaveExtraction): unknown[] =>
  extraction.diagnostics.filter((diagnostic) => diagnostic.code === "unknown-id");

/** Fall 5 of year five, & spring 3 of year one. */
const expectedSaveDate = (name: string) =>
  name === "game-1315159680-autosave.sav"
    ? { day: 5, season: "fall" }
    : { day: 3, season: "spring" };

const isLateSave = (name: string): boolean => name === "game-1315159680-autosave.sav";

const getSaveContext = (bundle: SaveBundle) => {
  const { completed, day } = extractSaveProgress(bundle);
  const progress = makeCompletedState(completed);
  const world = applySaveDay({ season: "spring", weather: "calm" }, day);
  return createProgressContext(
    progress,
    deriveProgressionState(progress, trackerData, false),
    world,
  );
};

const isFestivalInSeason = (source: Source, season: Season): boolean =>
  (source.type === "festival" || source.type === "festival_activity") &&
  trackerData.festivals[source.festivalId].date.season === season;

const isDoableMonsterDrop = (source: Source, ctx: ReturnType<typeof getSaveContext>): boolean =>
  source.type === "monster" && isSourceDoable(source, ctx);

const expectedCompleteness = (key: string) => (PARTIAL_KEYS.has(key) ? "unknown" : "complete");

const reachedRank = (
  quest: { townRankLevel?: number },
  renown: number,
  explicit: unknown,
): boolean =>
  (quest.townRankLevel !== undefined && quest.townRankLevel <= renown) ||
  explicit === 1 ||
  explicit === true;

const itemSources = () => recordValues(trackerData.items).flatMap((item) => item.sources);

const expectedMounts = (late: boolean) => ({
  appearances: new Set(late ? ["mistmare", "giant_chicken_gold", "giant_chicken_white"] : []),
  mistmareFact: late ? 1 : 0,
});

const expectedStatuses = (late: boolean) =>
  late
    ? {
        adeline: "romantic",
        balor: "romantic",
        caldarus: "platonic",
        celine: "platonic",
        eiland: "romantic",
        hayden: "romantic",
        juniper: "romantic",
        march: "romantic",
        reina: "romantic",
        ryis: "married",
        seridia: "platonic",
        valen: "platonic",
      }
    : {};

describe.each(SAVE_FILES)("real save %s", (name) => {
  let bundle: SaveBundle;

  beforeEach(async () => {
    bundle = await readSave(name);
  });

  it("reads the native farm number and creation version without using display names as identity", () => {
    expect(readSaveIdentity(bundle).identity).toStrictEqual({
      creationVersion: bundle.info?.creation_version,
      saveNumber: /^game-(?<saveNumber>\d+)-/u.exec(name)?.[1],
    });
  });

  it("reads the day the save was made on", () => {
    const { day, season, weather } = extractSave(bundle).day;

    const expected = expectedSaveDate(name);

    expect(day).toBe(expected.day);
    expect(season.value).toBe(expected.season);
    expect(season.completeness).toBe("complete");
    expect(weather.completeness).toBe("complete");
  });

  it("uses the save's museum progress for replica availability", () => {
    const ctx = getSaveContext(bundle);
    const replicas = itemSources().filter((source) => source.type === "artifact_replicator");

    expect(replicas.length).toBeGreaterThan(0);
    expect(replicas.some((source) => isSourceDoable(source, ctx))).toBe(isLateSave(name));
  });

  it("uses the save's mine progress for Void Powder availability", () => {
    const ctx = getSaveContext(bundle);
    const voidPowder = trackerData.items["void_powder" as ItemId].sources;

    expect(voidPowder.some((source) => source.type === "monster")).toBe(true);
    expect(voidPowder.some((source) => isDoableMonsterDrop(source, ctx))).toBe(isLateSave(name));
  });

  it("leaves out-of-date festivals unavailable in the save's current season", () => {
    const ctx = getSaveContext(bundle);
    const festivals = itemSources().filter((source) =>
      isFestivalInSeason(source, ctx.worldState.season),
    );

    expect(festivals.length).toBeGreaterThan(0);
    expect(festivals.some((source) => isSourceDoable(source, ctx))).toBe(false);
  });
});

describe.each(SAVE_FILES)("real save %s: progress & provenance", (name) => {
  let bundle: SaveBundle;

  beforeEach(async () => {
    bundle = await readSave(name);
  });

  it("holds no unrecognized IDs, so every field it fully records is complete", () => {
    const extraction = extractSave(bundle);

    expect(unrecognized(extraction)).toStrictEqual([]);

    for (const [key, field] of Object.entries(extraction.fields)) {
      const expected = expectedCompleteness(key);

      expect(field.completeness, `${key}: ${JSON.stringify(field.diagnostics)}`).toBe(expected);
    }
  });

  it("reads the actual break-ups setting", () => {
    const { fields } = extractSave(bundle);
    const late = name === "game-1315159680-autosave.sav";

    expect(bundle.player?.disable_break_ups).toBe(late);
    expect(fields.breakUpsDisabled).toMatchObject({ completeness: "complete", value: late });
  });

  it("reads the Mistmare fact & unlocked mount appearances", () => {
    const { fields } = extractSave(bundle);
    const expected = expectedMounts(isLateSave(name));
    const facts = bundle.gamedata?.t2_world_facts as Record<string, unknown>;

    expect(facts.cutscene_seen_reveal_mistmare).toBe(expected.mistmareFact);
    expect(fields.mountAppearances).toMatchObject({
      completeness: "complete",
      value: expected.appearances,
    });
  });

  it("reads the actual household statuses", () => {
    const { fields } = extractSave(bundle);

    expect(fields.villagerRelationships).toMatchObject({
      completeness: "complete",
      value: expectedStatuses(isLateSave(name)),
    });
  });

  it("leaves child choice undeclared in a childless save", () => {
    const { fields } = extractSave(bundle);
    const facts = bundle.gamedata?.t2_world_facts as Record<string, unknown>;

    expect(bundle.player?.children).toStrictEqual([]);
    expect(bundle.player?.pending_child).toBeNull();
    expect(facts.pending_stork_visit).toBe(0);
    expect(fields.childChoice).toMatchObject({ completeness: "unknown", value: "undeclared" });
  });

  it("credits every reached rank even when its historical completion fact is false", () => {
    const facts = bundle.gamedata?.t2_world_facts as Record<string, unknown>;
    const renown = facts.renown as number;
    const { completed } = extractSaveProgress(bundle);
    const rankQuests = recordEntries(trackerData.quests.story).filter(
      ([, quest]) => quest.townRankLevel !== undefined,
    );

    expect(rankQuests).toHaveLength(9);

    const reachedQuests = rankQuests.filter(([id, quest]) =>
      reachedRank(quest, renown, facts[`quest_${id}_complete`]),
    );
    for (const [id] of reachedQuests) {
      expect([id, completed.questStates?.[id]]).toStrictEqual([id, "completed"]);
    }
  });

  it("retains the creation version & playtime that identify it", () => {
    const { identity } = extractSave(bundle);

    expect(identity.creationVersion.completeness).toBe("complete");
    expect(identity.creationVersion.value).toMatchObject({
      major: expect.any(Number) as unknown,
      minor: expect.any(Number) as unknown,
      patch: expect.any(Number) as unknown,
    });
    expect(identity.playtime.value).toBeGreaterThan(0);
  });
});

const lateSaveOverInferredHousehold = async () => {
  const bundle = await readSave("game-1315159680-autosave.sav");
  const partners = ["adeline", "balor", "eiland", "hayden", "juniper", "march", "reina"];
  const fresh: SyncState = {
    farm: null,
    history: { provenance: {}, resolutions: {} },
    progress: makeCompletedState(),
  };
  const state: SyncState = {
    farm: readSaveIdentity(bundle).identity,
    history: {
      provenance: {
        "villagerRelationships/ryis": { source: "unknown" },
        ...Object.fromEntries(
          partners.map((id) => [`villagerRelationships/${id}`, { source: "inferred" as const }]),
        ),
      },
      resolutions: {},
    },
    progress: makeCompletedState({
      villagerRelationships: {
        ...Object.fromEntries(partners.map((id) => [id, "platonic" as const])),
        ["ryis" as VillagerId]: "married",
      },
    }),
  };
  const incoming = { extraction: extractSave(bundle), farm: readSaveIdentity(bundle).identity };
  return { fresh, incoming, partners, state };
};

const householdQuestion = (outcome: ReturnType<typeof applySyncBundle>) => {
  const asking = requireKind(outcome, "ask");
  return requireKind(asking.questions[0], "facts");
};

const expectedHousehold = (
  answer: "accept" | "keep",
  state: SyncState,
  extraction: SaveExtraction,
) =>
  answer === "keep"
    ? state.progress.villagerRelationships
    : extraction.fields.villagerRelationships.value;

describe("reported saves", () => {
  it("recovers the nine rank quests in the reported late-game save", async () => {
    const bundle = await readSave("game-1315159680-autosave.sav");
    const facts = bundle.gamedata?.t2_world_facts as Record<string, unknown>;

    expect(facts.renown).toBeGreaterThanOrEqual(100);
    expect(facts.quest_reach_copper_star_town_rank_complete).toBe(0);
    expect(facts.quest_reach_mistril_star_town_rank_complete).toBe(1);

    const { completed } = extractSaveProgress(bundle);
    const rankIds = recordEntries(trackerData.quests.story)
      .filter(([, quest]) => quest.townRankLevel !== undefined)
      .map(([id]) => id);

    expect(rankIds).toHaveLength(9);

    for (const id of rankIds) {
      expect([id, completed.questStates?.[id]]).toStrictEqual([id, "completed"]);
    }
  });

  it("records Ryis as the spouse & Adeline as dating in the native save facts", async () => {
    const bundle = await readSave("game-1315159680-autosave.sav");
    const facts = bundle.gamedata?.t2_world_facts as Record<string, unknown>;

    expect(facts.ryis_is_spouse).toBe(1);
    expect(facts.adeline_is_dating).toBe(1);
  });

  it("imports Ryis as the spouse over the other dating flags & leaves child choice undeclared", async () => {
    const bundle = await readSave("game-1315159680-autosave.sav");
    const { completed } = extractSaveProgress(bundle);

    expect(completed.villagerRelationships?.["ryis" as VillagerId]).toBe("married");
    expect(completed.villagerRelationships?.["adeline" as VillagerId]).toBe("romantic");
    expect(completed.breakUpsDisabled).toBe(true);
    expect(
      Object.values(
        requireFixture(completed.villagerRelationships, "Missing imported relationships"),
      ).filter((rel) => rel === "romantic"),
    ).toHaveLength(7);
    expect(completed.childChoice).toBe("undeclared");
  });

  it("keeps the many-removals household warning for a late save over pre-provenance progress", async () => {
    const { fresh, incoming, state } = await lateSaveOverInferredHousehold();
    const outcome = applySyncBundle(state, incoming, { fresh });

    expect(outcome.kind).toBe("ask");

    expect(requireKind(outcome, "ask").questions).toHaveLength(1);

    const question = householdQuestion(outcome);

    expect(question).toMatchObject({ field: "household", kind: "facts", reason: "many-removals" });
  });

  it("reports every changed relationship & break-ups setting in the household warning", async () => {
    const { fresh, incoming, partners, state } = await lateSaveOverInferredHousehold();
    const question = householdQuestion(applySyncBundle(state, incoming, { fresh }));

    // Seven inferred friendships change laterally, four friendships are added, & break-ups change.
    expect(question.differences).toHaveLength(12);
    expect(
      question.differences
        .filter(({ direction }) => direction === "backward")
        .map(({ key }) => key)
        .toSorted(),
    ).toStrictEqual(partners.map((id) => `villagerRelationships/${id}`).toSorted());
    expect(new Set(question.differences.map(({ field }) => field))).toStrictEqual(
      new Set(["villagerRelationships", "breakUpsDisabled"]),
    );
    expect(question.differences.every(({ reason }) => reason === "many-removals")).toBe(true);
  });

  it.each(["keep", "accept"] as const)(
    "settles the many-removals household warning with %s",
    async (answer) => {
      const { fresh, incoming, state } = await lateSaveOverInferredHousehold();
      const question = householdQuestion(applySyncBundle(state, incoming, { fresh }));
      const settled = applySyncBundle(state, incoming, {
        answers: { [question.id]: answer },
        fresh,
      });

      expect(settled.kind).toBe("applied");

      const { progress } = requireKind(settled, "applied").result.state;
      const expected = expectedHousehold(answer, state, incoming.extraction);

      expect(progress.villagerRelationships).toStrictEqual(expected);
      expect(progress.breakUpsDisabled).toBe(answer === "accept");
    },
  );
});

const isSwitchedOffPerk = ([id, active]: [string, boolean], owned: string[]): boolean =>
  !active && owned.includes(id);

const horseListEdit =
  (renamedKey?: string) =>
  (copy: SaveBundle): void => {
    const lists = copy.player?.animal_variant_unlocks as Record<string, unknown>;
    if (hasText(renamedKey)) {
      lists[renamedKey] = lists.horse;
    }
    delete lists.horse;
  };

describe("fields mutated from a real save", () => {
  let bundle: SaveBundle;

  beforeEach(async () => {
    // The largest save is the furthest-played, so it has an entry in every field.
    const [largest] = SAVE_FILES.toSorted(
      (left, right) =>
        readFileSync(path.join(SAVE_DIR, right)).length -
        readFileSync(path.join(SAVE_DIR, left)).length,
    );
    bundle = await readSave(largest);
  });

  it("leaves an absent field unknown with no value, keeping the rest complete", () => {
    const { fields } = extractSave(
      mutated(bundle, (copy) => {
        delete copy.player?.perks;
      }),
    );

    expect(fields.unlockedPerks).toMatchObject({
      completeness: "unknown",
      diagnostics: [{ code: "absent", path: "player.perks" }],
      value: undefined,
    });
    expect(fields.almanac.completeness).toBe("complete");
  });

  it("credits default cosmetics for an absent list without marking it complete", () => {
    const { fields } = extractSave(
      mutated(bundle, (copy) => {
        delete copy.player?.cosmetic_unlocks;
      }),
    );

    expect(fields.cosmetics.completeness).toBe("unknown");
    expect(fields.cosmetics.value?.size).toBeGreaterThan(0);
  });

  it("leaves a malformed field unknown with no value", () => {
    const { fields } = extractSave(
      mutated(bundle, (copy) => {
        requireFixture(copy.gamedata, "Missing native gamedata").museum_progress = "all of it";
      }),
    );

    expect(fields.museum).toMatchObject({
      completeness: "unknown",
      diagnostics: [{ code: "not-a-list", path: "gamedata.museum_progress" }],
      value: undefined,
    });
  });

  it("imports bought perks the player has switched off", () => {
    const player = bundle.player as {
      perks: string[];
      stats: { perks_active: Record<string, boolean> };
    };
    const switchedOff = Object.entries(player.stats.perks_active)
      .filter((entry) => isSwitchedOffPerk(entry, player.perks))
      .map(([id]) => id);

    expect(switchedOff.length).toBeGreaterThan(0);

    const imported = requireFixture(
      extractSave(bundle).fields.unlockedPerks.value,
      "Missing imported perks",
    );
    for (const id of switchedOff) {
      expect([id, imported.has(id as never)]).toStrictEqual([id, true]);
    }
  });

  it("marks a field with a renamed ID unknown but keeps its other values", () => {
    const original = requireFixture(
      extractSave(bundle).fields.unlockedPerks.value,
      "Missing imported perks",
    );
    const [renamedId] = original;
    const renamed = mutated(bundle, (copy) => {
      const list = copy.player?.perks as string[];
      list[list.indexOf(renamedId)] = `${renamedId}_renamed`;
    });
    const { fields } = extractSave(renamed);

    expect(fields.unlockedPerks.completeness).toBe("unknown");
    expect(fields.unlockedPerks.diagnostics).toStrictEqual([
      { code: "unknown-id", id: `${renamedId}_renamed`, path: "player.perks" },
    ]);
    expect(fields.unlockedPerks.value?.size).toBe(original.size - 1);

    // The additive import still merges every recognized value & warns about the renamed one.
    const { completed, warnings } = extractSaveProgress(renamed);

    expect(completed.unlockedPerks).toStrictEqual(fields.unlockedPerks.value);
    expect(warnings).toContainEqual(fields.unlockedPerks.diagnostics[0]);
  });

  it.each([
    ["missing", undefined],
    ["renamed", "mount_horse"],
  ])("marks mount appearances unknown when the horse's list is %s", (_label, renamedKey) => {
    const { fields } = extractSave(mutated(bundle, horseListEdit(renamedKey)));

    expect(fields.mountAppearances.completeness).toBe("unknown");
    expect(fields.mountAppearances.value).toContain("mistmare");
    expect(fields.animals.completeness).toBe("unknown");
  });

  it("keeps the Mistmare complete when only its historical scene is renamed", () => {
    const { fields } = extractSave(
      mutated(bundle, (copy) => {
        const scenes = copy.gamedata?.scene_history as string[];

        expect(scenes).toContain("reveal_mistmare");

        scenes[scenes.indexOf("reveal_mistmare")] = "reveal_mistmare_renamed";
      }),
    );

    expect(fields.animals.completeness).toBe("complete");
    expect(fields.mountAppearances.completeness).toBe("complete");
    expect(fields.mountAppearances.value).toContain("mistmare");
  });

  it("marks levels unknown when a villager's heart level is missing", () => {
    const [villagerId] = Object.keys(trackerData.villagers);
    const { fields } = extractSave(
      mutated(bundle, (copy) => {
        const facts = copy.gamedata?.t2_world_facts as Record<string, unknown>;
        delete facts[`${villagerId}_heart_level`];
      }),
    );

    expect(fields.heartLevels.completeness).toBe("unknown");
    expect(fields.skillLevels.completeness).toBe("complete");
  });
});
