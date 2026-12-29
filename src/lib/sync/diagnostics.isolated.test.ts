import { safeParse } from "valibot";
import { describe, expect, it, vi } from "vitest";

import { DIAGNOSTIC_ID_SOURCES } from "#lib/engine/diagnostic-id-sources.js";
import { extractSave } from "#lib/engine/import-save.js";
import type { SaveImportWarning } from "#lib/engine/import-save/extraction.js";
import {
  MAX_SYNC_EVENTS,
  MAX_SYNC_LOG_BYTES,
  SyncLogSchema,
} from "#lib/feedback/sync-log-schema.js";
import type { SyncLog } from "#lib/feedback/sync-log-schema.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { mutableCopy } from "#lib/utils/mutable.js";

import { createSyncDiagnostics } from "./diagnostics.svelte.js";
import type { PrivateValues } from "./diagnostics.svelte.js";
import { buildFollowLink } from "./follow/codes.js";
import type { FollowKey } from "./follow/codes.js";
import { mailboxIdFor } from "./follow/keys.js";
import type { SyncApplyOutcome } from "./lane-state.js";
import type { ReadSave } from "./read-save.js";

const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8" as FollowKey;
const TOKEN = "HxwbGhkYFxYVFBMSERAPDg0MCwoJCAcGBQQDAgEAAAA";

const mutableExtraction = (...args: Parameters<typeof extractSave>) =>
  mutableCopy(extractSave(...args));

const fixture = async (): Promise<Mutable<ReadSave>> => ({
  completed: {},
  day: { season: undefined, weather: undefined },
  extraction: mutableExtraction({
    player: {
      items_acquired: [
        "unknown_turnip_v2",
        "SecretFarmer",
        "SecretFarm",
        KEY,
        TOKEN,
        await mailboxIdFor(KEY),
        "1315159680",
        buildFollowLink(KEY),
        String.raw`C:\Users\SecretFarmer\save.sav`,
      ],
    },
  }),
  fileName: "game-1315159680-autosave.sav",
  gameDate: undefined,
  gameVersion: "1.0.8",
  hash: "private-file-hash",
  metadata: {
    farmName: "SecretFarm",
    identity: { creationVersion: null, saveNumber: "1315159680" },
    importedAt: 100,
    playerName: "SecretFarmer",
  },
  modified: 100,
  names: { farm: ["SecretFarm"], player: ["SecretFarmer"] },
  playtime: 123,
});

const NOTHING_PRIVATE = { credentials: [], farmNames: [], farmNumbers: [], playerNames: [] };

describe("unknown IDs in sync diagnostics", () => {
  it("withholds an ID from an unclassified source even when its text looks harmless", async () => {
    const save = await fixture();
    save.extraction.fields.almanac = {
      completeness: "unknown",
      diagnostics: [
        {
          code: "unknown-id",
          id: "harmless_game_id",
          path: "gamedata.pet.name",
        } as unknown as SaveImportWarning,
      ],
      untracked: [],
      value: new Set(),
    };
    const log = createSyncDiagnostics();
    await log.record(save, { kind: "skipped" }, NOTHING_PRIVATE);

    expect(
      log
        .snapshot("build", "manual")
        .events[0].unknownFields.find(({ field }) => field === "almanac")?.ids,
    ).toStrictEqual(["[redacted]"]);
  });

  it.each([
    ...DIAGNOSTIC_ID_SOURCES,
    "player.animal_variant_unlocks.cow",
    "player.animal_cosmetic_unlocks.cow",
  ] as const)("keeps game IDs from classified source %s", async (path) => {
    const save = await fixture();
    save.extraction.fields.almanac = {
      completeness: "unknown",
      diagnostics: [{ code: "unknown-id", id: "future_game_item", path }],
      untracked: [],
      value: new Set(),
    };
    const log = createSyncDiagnostics();
    await log.record(save, { kind: "skipped" }, NOTHING_PRIVATE);

    expect(
      log
        .snapshot("build", "manual")
        .events[0].unknownFields.find(({ field }) => field === "almanac")?.ids,
    ).toStrictEqual(["future_game_item"]);
  });
});

/** The IDs a log publishes for a save holding `ids` & these names. */
const publishedIds = async (
  ids: string[],
  names: ReadSave["names"],
  privateValues: PrivateValues = NOTHING_PRIVATE,
): Promise<readonly string[] | undefined> => {
  const log = createSyncDiagnostics();
  const save = {
    ...(await fixture()),
    extraction: extractSave({ player: { items_acquired: ids } }),
    metadata: {
      farmName: null,
      identity: { creationVersion: null, saveNumber: null },
      importedAt: 100,
      playerName: null,
    },
    names,
  };
  await log.record(save, { kind: "skipped" }, privateValues);
  return log
    .snapshot("build", "manual")
    .events[0].unknownFields.find(({ field }) => field === "almanac")?.ids;
};

const ASK: SyncApplyOutcome = {
  kind: "ask",
  questions: [
    {
      differences: [
        {
          applied: false,
          direction: "backward",
          field: "renown",
          key: "private-fact-key",
          kind: "level",
          local: "10",
          policy: "ask-first",
          provenance: "manual",
          save: "5",
        },
      ],
      field: "renown",
      id: "private-question-id",
      kind: "facts",
      reason: "level-decrease",
    },
  ],
};

const recordPrivateSave = async () => {
  const log = createSyncDiagnostics();
  const save = await fixture();
  await log.record(save, ASK, { ...NOTHING_PRIVATE, credentials: [KEY, TOKEN] });
  const snapshot = log.snapshot("build-123", "following");
  return { log, save, snapshot };
};

describe("public sync diagnostics: private values in one save", () => {
  it("projects useful public facts & replaces private IDs", async () => {
    const { snapshot } = await recordPrivateSave();

    expect(safeParse(SyncLogSchema, snapshot).success).toBe(true);
    expect(snapshot).toMatchObject({
      appBuild: "build-123",
      events: [
        {
          gameVersion: "1.0.8",
          outcome: "ask",
          policies: [{ count: 1, field: "renown", policy: "ask-first" }],
        },
      ],
      lane: "following",
      protocolVersion: 1,
    });
    expect(snapshot.events[0].unknownFields).toContainEqual({
      field: "almanac",
      ids: ["unknown_turnip_v2", "[redacted]"],
    });
  });

  it("strips names, paths, numbers, codes, keys & mailbox IDs", async () => {
    const { snapshot } = await recordPrivateSave();

    const body = JSON.stringify(snapshot);
    for (const secret of [
      "SecretFarmer",
      "SecretFarm",
      "1315159680",
      KEY,
      TOKEN,
      await mailboxIdFor(KEY),
      buildFollowLink(KEY),
      "private-question-id",
      "private-fact-key",
      "private-file-hash",
    ]) {
      expect(body).not.toContain(secret);
    }
  });

  it("uses a stable farm hash within one session & a different hash in another", async () => {
    const { log, save, snapshot } = await recordPrivateSave();

    expect(snapshot.events[0].farmHash).toMatch(/^[a-f0-9]{64}$/u);

    await log.record(save, { kind: "skipped" }, NOTHING_PRIVATE);

    expect(log.snapshot("build", "computer").events[1].farmHash).toBe(snapshot.events[0].farmHash);

    const otherSession = createSyncDiagnostics();
    await otherSession.record(save, { kind: "skipped" }, NOTHING_PRIVATE);

    expect(otherSession.snapshot("build", "computer").events[0].farmHash).not.toBe(
      snapshot.events[0].farmHash,
    );
  });

  it("never publishes playtime, which would link one player's reports", async () => {
    const log = createSyncDiagnostics();
    await log.record(await fixture(), ASK, NOTHING_PRIVATE);
    log.status("waiting");
    const { events } = log.snapshot("build", "manual");

    expect(events).toHaveLength(2);
    // Naming `playtime` as an unknown field is fine: that says it couldn't be read, not its value.
    expect(JSON.stringify(events)).not.toContain('"playtime":');
    expect(
      safeParse(SyncLogSchema, {
        appBuild: "build",
        events: [{ ...events[0], playtime: 123 }],
        lane: "manual",
        protocolVersion: 1,
      }).success,
    ).toBe(false);
  });

  it.each([
    [
      "a spaced name, however it's joined",
      "Mary Jane",
      ["mary_jane_note", "maryjane", "Mary-Jane"],
    ],
    ["each word of the character's name", "Mary Jane", ["mary", "jane.note", "summary_x"]],
    ["an accented name", "Zoë", ["zoe_note", "ZOE"]],
    ["a short name as a whole word", "Al", ["al", "al_note"]],
    ["a letter Unicode won't decompose", "Søren", ["soren_note", "SØREN"]],
    ["a stroked letter", "Łukasz", ["lukasz_note"]],
    ["a sharp s", "Straße", ["strasse_x"]],
    ["a ligature", "Ælfric", ["aelfric_x"]],
    ["a short name beside a capital or digit", "Bo", ["BoNote", "bo2", "2bo"]],
    ["a short name before an acronym boundary", "Bo", ["BONote"]],
  ])("redacts %s", async (_label, player, ids) => {
    const published = await publishedIds(ids, { farm: [], player: [player] });

    expect(published).toStrictEqual(["[redacted]"]);
  });

  it("keeps ordinary IDs that a short name or a farm's words only happen to touch", async () => {
    const ids = ["almanac_new", "unknown_turnip", "rose_bush", "farm_gate", "boat_2"];
    const published = await publishedIds(ids, { farm: ["Rose Farm"], player: ["Al", "u", "Bo"] });

    expect(published).toStrictEqual(ids);
  });

  it("redacts a farm's whole name however it's joined", async () => {
    const published = await publishedIds(["rose_farm_sign", "RoseFarm", "rose_bush"], {
      farm: ["Rose Farm"],
      player: [],
    });

    expect(published).toStrictEqual(["[redacted]", "rose_bush"]);
  });

  it("checks every name a save holds, & the farm being replaced", async () => {
    const save = { farm: ["Rosewood", "Oakhill"], player: ["Bo", "Alicia"] };
    const outgoing = { ...NOTHING_PRIVATE, farmNames: ["Old Pines"], playerNames: ["Priya"] };
    const published = await publishedIds(
      ["oakhill_sign", "alicia_note", "old_pines", "priya_note", "new_item"],
      save,
      outgoing,
    );

    expect(published).toStrictEqual(["[redacted]", "new_item"]);
  });

  it("keeps game-owned IDs without guessing personal information from their shape", async () => {
    const ids = ["future_item_2027_01_02", "prototype_15551234567", "192.168.1.10"];

    await expect(publishedIds(ids, { farm: ["Rose Farm"], player: ["Bo"] })).resolves.toStrictEqual(
      ids,
    );
  });
});

const pendingHashFixture = async () => {
  const log = createSyncDiagnostics();
  const save = {
    ...(await fixture()),
    extraction: extractSave({ player: { items_acquired: ["Alicia_note", "kept_id"] } }),
    names: { farm: [], player: [] },
  };
  const hashed = Promise.withResolvers<ArrayBuffer>();
  const hash = vi.spyOn(crypto.subtle, "digest").mockReturnValueOnce(hashed.promise);
  return { hash, hashed, log, save };
};

const logWithoutKnownPlayerName = async () => {
  const log = createSyncDiagnostics();
  const first = {
    ...(await fixture()),
    extraction: extractSave({ player: { items_acquired: ["Alicia_note", "kept_id"] } }),
    metadata: {
      farmName: null,
      identity: { creationVersion: null, saveNumber: null },
      importedAt: 100,
      playerName: null,
    },
    names: { farm: [], player: [] },
  };
  await log.record(first, { kind: "skipped" }, NOTHING_PRIVATE);
  return { first, log };
};

type DiagnosticLog = ReturnType<typeof createSyncDiagnostics>;
type DiagnosticSnapshot = ReturnType<DiagnosticLog["snapshot"]>;

const hasRedactedAlmanacIds = ({
  field,
  ids,
}: DiagnosticSnapshot["events"][number]["unknownFields"][number]): boolean =>
  field === "almanac" && JSON.stringify(ids) === JSON.stringify(["[redacted]", "kept_id"]);

const recordNewlyKnownName = async (log: DiagnosticLog, save: ReadSave): Promise<void> => {
  await log.record(
    {
      ...save,
      metadata: { ...save.metadata, identity: { creationVersion: null, saveNumber: null } },
      names: { farm: [], player: ["Alicia"] },
    },
    { kind: "skipped" },
    NOTHING_PRIVATE,
  );
};

const expectRedactedBufferedEvent = (snapshot: DiagnosticSnapshot): void => {
  expect(snapshot.events).toHaveLength(2);
  expect(snapshot.events[0].unknownFields).toContainEqual({
    field: "almanac",
    ids: ["[redacted]", "kept_id"],
  });
  expect(JSON.stringify(snapshot)).not.toContain("Alicia");
};

const finishPendingHash = async (
  log: DiagnosticLog,
  hashed: ReturnType<typeof Promise.withResolvers<ArrayBuffer>>,
  pending: Promise<void>,
): Promise<DiagnosticSnapshot> => {
  hashed.resolve(new ArrayBuffer(32));
  await pending;
  return log.snapshot("build", "manual");
};

describe("public sync diagnostics: private context across saves", () => {
  it("redacts buffered IDs as soon as a later save supplies a missing name", async () => {
    const { first, log } = await logWithoutKnownPlayerName();

    expect(JSON.stringify(log.snapshot("build", "manual"))).toContain("Alicia_note");

    const pending = log.record(
      { ...first, names: { farm: [], player: ["Alicia"] } },
      { kind: "skipped" },
      NOTHING_PRIVATE,
    );

    // The old preview must already be safe while the new event's crypto is pending.
    expect(JSON.stringify(log.snapshot("build", "manual"))).not.toContain("Alicia");

    await pending;
    const snapshot = log.snapshot("build", "manual");

    expect(safeParse(SyncLogSchema, snapshot).success).toBe(true);
    expect(snapshot.events).toHaveLength(2);
    expect(
      snapshot.events.every(({ unknownFields }) =>
        unknownFields.some((field) => hasRedactedAlmanacIds(field)),
      ),
    ).toBe(true);
  });

  it("remembers private context across farm and credential changes", async () => {
    const log = createSyncDiagnostics();
    const base = {
      ...(await fixture()),
      extraction: extractSave({ player: { items_acquired: ["kept_id"] } }),
    };
    await log.record(base, { kind: "skipped" }, { ...NOTHING_PRIVATE, credentials: [KEY] });
    await log.record(
      { ...base, names: { farm: ["Second Farm"], player: ["Second Player"] } },
      { kind: "skipped" },
      NOTHING_PRIVATE,
    );
    await log.record(
      {
        ...base,
        extraction: extractSave({
          player: { items_acquired: ["kept_id", "SecretFarmer_note", KEY] },
        }),
        names: { farm: ["Third Farm"], player: ["Third Player"] },
      },
      { kind: "skipped" },
      NOTHING_PRIVATE,
    );
    const snapshot = log.snapshot("build", "manual");

    expect(snapshot.events).toHaveLength(3);
    expect(snapshot.events.at(-1)?.unknownFields).toContainEqual({
      field: "almanac",
      ids: ["kept_id", "[redacted]"],
    });
    expect(JSON.stringify(snapshot)).not.toContain("SecretFarmer");
    expect(JSON.stringify(snapshot)).not.toContain(KEY);
  });

  it("redacts all IDs rather than forgetting private values when its comparison budget fills", async () => {
    await expect(
      publishedIds(
        ["ordinary_new_id"],
        { farm: [], player: [] },
        {
          ...NOTHING_PRIVATE,
          credentials: ["x".repeat(17 * 1024)],
        },
      ),
    ).resolves.toStrictEqual(["[redacted]"]);
  });

  it("rechecks an event whose hashing finishes after a private name becomes known", async () => {
    const { hash, hashed, log, save } = await pendingHashFixture();
    try {
      const pending = log.record(save, { kind: "skipped" }, NOTHING_PRIVATE);
      await vi.waitFor(() => {
        expect(hash).toHaveBeenCalledTimes(1);
      });
      await recordNewlyKnownName(log, save);

      expect(log.snapshot("build", "manual").events).toHaveLength(1);

      const snapshot = await finishPendingHash(log, hashed, pending);

      expectRedactedBufferedEvent(snapshot);
    } finally {
      hashed.resolve(new ArrayBuffer(32));
      hash.mockRestore();
    }
  });
});

const fillLogWithSaves = async (
  log: ReturnType<typeof createSyncDiagnostics>,
  save: Awaited<ReturnType<typeof fixture>>,
) => {
  await Promise.all(
    Array.from({ length: MAX_SYNC_EVENTS }, () =>
      log.record(save, { kind: "skipped" }, NOTHING_PRIVATE),
    ),
  );
};

const saveWithShortPrivateIds = async () => {
  const save = await fixture();
  save.metadata.identity.saveNumber = null;
  save.gameVersion = null;
  save.names = { farm: [], player: [] };
  const populated = new Set([
    "almanac",
    "almanacRecipes",
    "animalCosmetics",
    "animals",
    "cosmetics",
    "mountAppearances",
    "museum",
    "petCosmetics",
    "petSkins",
    "questStates",
    "spells",
    "unlockedPerks",
  ]);
  for (const [field, extracted] of Object.entries(save.extraction.fields)) {
    extracted.completeness = populated.has(field) ? "unknown" : "complete";
    extracted.diagnostics = populated.has(field)
      ? [
          { code: "unknown-id", id: "a", path: "player.items_acquired" },
          { code: "unknown-id", id: "x".repeat(48), path: "player.items_acquired" },
        ]
      : [];
  }
  return save;
};

const expectRedactedByteLimit = (log: DiagnosticLog): void => {
  const during = log.snapshot("build", "manual");

  expect(during.events.length).toBeGreaterThan(0);
  expect(during.events[0].unknownFields[0].ids).toContain("[redacted]");
  expect(new TextEncoder().encode(JSON.stringify(during)).byteLength).toBeLessThanOrEqual(
    MAX_SYNC_LOG_BYTES,
  );
  expect(safeParse(SyncLogSchema, during).success).toBe(true);
};

describe("public sync diagnostics: game IDs & payload limits", () => {
  it("exports game ID diagnostics without copying unrelated player-entered values", async () => {
    const save = await fixture();
    save.extraction = mutableExtraction({
      gamedata: { maximum_mines_level: "Private Malformed Value" },
      player: {
        children: [{ name: "Private Child Name" }],
        farm_name: "Private Farm Name",
        items_acquired: ["new_game_item"],
        name: "Private Player Name",
      },
    });
    const log = createSyncDiagnostics();
    await log.record(save, { kind: "skipped" }, NOTHING_PRIVATE);
    const snapshot = log.snapshot("build", "manual");

    expect(snapshot.events[0].unknownFields).toContainEqual({
      field: "almanac",
      ids: ["new_game_item"],
    });

    const payload = JSON.stringify(snapshot);
    for (const privateValue of [
      "Private Child Name",
      "Private Farm Name",
      "Private Player Name",
      "Private Malformed Value",
    ]) {
      expect(payload).not.toContain(privateValue);
    }
  });

  it("keeps the byte limit during a recheck that expands short IDs into redaction markers", async () => {
    const log = createSyncDiagnostics();
    const save = await saveWithShortPrivateIds();
    await fillLogWithSaves(log, save);
    const before = log.snapshot("build", "manual");

    expect(before.events.length).toBeGreaterThan(0);
    expect(safeParse(SyncLogSchema, before).success).toBe(true);

    const pending = log.record(
      { ...save, names: { farm: [], player: ["a"] } },
      { kind: "skipped" },
      NOTHING_PRIVATE,
    );
    try {
      expectRedactedByteLimit(log);
    } finally {
      await pending;
    }
  });

  it("records a save without a farm number when no random salt can be made", async () => {
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      throw new Error("Unavailable");
    });
    const save = await fixture();
    save.metadata.identity.saveNumber = null;
    const log = createSyncDiagnostics();
    await log.record(save, { kind: "skipped" }, NOTHING_PRIVATE);

    expect(log.snapshot("build", "manual").events).toMatchObject([{ farmHash: null }]);
  });
});

const saveWithLargeUnknownIdReports = async () => {
  const save = await fixture();
  for (const field of Object.values(save.extraction.fields)) {
    field.completeness = "unknown";
    field.diagnostics = Array.from({ length: 40 }, (_value, index) => ({
      code: "unknown-id",
      id: `unknown_${index}_${"x".repeat(80)}`,
      path: "player.items_acquired",
    }));
  }
  return save;
};

describe("public sync diagnostics: event delivery & validation", () => {
  it("bounds events and returns independent snapshots", () => {
    const log = createSyncDiagnostics();
    log.status("unreadable");
    for (let index = 0; index < MAX_SYNC_EVENTS; index++) {
      log.status("waiting");
    }
    const snapshot = log.snapshot("build", "manual");

    expect(snapshot.events).toHaveLength(MAX_SYNC_EVENTS);
    expect(snapshot.events.every((event) => event.outcome === "waiting")).toBe(true);

    (snapshot as Mutable<SyncLog>).events.pop();

    expect(log.snapshot("build", "manual").events).toHaveLength(MAX_SYNC_EVENTS);
  });

  it("keeps event order when hashing finishes after a later status", async () => {
    const log = createSyncDiagnostics();
    const pending = log.record(await fixture(), ASK, NOTHING_PRIVATE);
    log.status("waiting");
    await pending;

    expect(log.snapshot("build", "following").events.map((event) => event.outcome)).toStrictEqual([
      "ask",
      "waiting",
    ]);
  });

  it("records the computer's upload results as bare outcomes", () => {
    const log = createSyncDiagnostics();
    const uploads = [
      "uploaded",
      "upload-paused",
      "upload-rate-limited",
      "upload-too-large",
      "upload-unreachable",
      "code-renewed",
    ] as const;
    for (const outcome of uploads) {
      log.status(outcome);
    }
    const snapshot = log.snapshot("build", "computer");

    expect(safeParse(SyncLogSchema, snapshot).success).toBe(true);
    expect(snapshot.events).toStrictEqual(
      uploads.map((outcome) => ({
        farmHash: null,
        gameVersion: null,
        outcome,
        policies: [],
        unknownFields: [],
      })),
    );

    // The closed schema takes no counter, mailbox ID, hash, or size beside an upload's outcome.
    const [event] = snapshot.events;
    for (const extra of [{ counter: 3 }, { mailboxId: "m" }, { hash: "h" }, { size: 10 }]) {
      expect(
        safeParse(SyncLogSchema, { ...snapshot, events: [{ ...event, ...extra }] }).success,
      ).toBe(false);
    }
  });

  it("keeps large unknown-ID reports within the payload byte limit", async () => {
    const save = await saveWithLargeUnknownIdReports();
    const log = createSyncDiagnostics();
    await Promise.all(
      Array.from({ length: MAX_SYNC_EVENTS }, () =>
        log.record(save, ASK, { ...NOTHING_PRIVATE, credentials: [KEY, TOKEN] }),
      ),
    );
    const snapshot = log.snapshot("build", "following");

    expect(snapshot.events.length).toBeGreaterThan(0);
    expect(snapshot.events.length).toBeLessThan(MAX_SYNC_EVENTS);
    expect(new TextEncoder().encode(JSON.stringify(snapshot)).byteLength).toBeLessThanOrEqual(
      MAX_SYNC_LOG_BYTES,
    );
    expect(safeParse(SyncLogSchema, snapshot).success).toBe(true);
    expect(
      safeParse(SyncLogSchema, {
        ...snapshot,
        events: Array.from({ length: MAX_SYNC_EVENTS }, () => snapshot.events[0]),
      }).success,
    ).toBe(false);
  });

  it("rejects raw metadata and credentials at the payload boundary", () => {
    const log = createSyncDiagnostics().snapshot("build", "manual");

    expect(safeParse(SyncLogSchema, log).success).toBe(true);
    expect(safeParse(SyncLogSchema, { ...log, key: KEY }).success).toBe(false);
    expect(
      safeParse(SyncLogSchema, { ...log, lane: { key: KEY, kind: "following" } }).success,
    ).toBe(false);
  });
});
