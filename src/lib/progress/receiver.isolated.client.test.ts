import { setTimeout as delay } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GAME_DAY } from "#lib/engine/game-calendar.js";
import { readProgressBlob } from "#lib/stores/progress-storage.js";
import { serializeStoredProgress } from "#lib/stores/progress-storage/serialize.js";
import { QUARANTINE_STORAGE_KEY } from "#lib/stores/storage-keys.js";
import { syncDiagnostics } from "#lib/sync/diagnostics.svelte.js";
import type { FollowKey } from "#lib/sync/follow/codes.js";
import { sealEnvelope } from "#lib/sync/follow/envelope.js";
import { deriveFollowKeys, mailboxIdFor } from "#lib/sync/follow/keys.js";
import type { MailboxSubscriber } from "#lib/sync/follow/mailbox-socket.js";
import { encodeSavePayload } from "#lib/sync/follow/payload.js";
import type { ReadResult } from "#lib/sync/follow/relay-client.js";
import type {
  Receiver,
  ReceiverOptions,
  ReceiverStatus,
  SyncTell,
} from "#lib/sync/receiver/contract.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { readStored } from "#lib/test-utils/read-stored.js";
import { buildSavBytes } from "#lib/test-utils/sav.js";

const PROGRESS_KEY = "mistria-fyi:progress";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8" as FollowKey;
const OTHER_KEY = "HxwbGhkYFxYVFBMSERAPDg0MCwoJCAcGBQQDAgEAAAA" as FollowKey;
const FOLLOWING = { key: KEY, kind: "following" };
const SEASON = 28 * GAME_DAY;
const FARM_FILE = "game-1315159680-autosave.sav";
const OTHER_FARM_FILE = "game-2000000000-autosave.sav";

type Local = Record<string, unknown>;

const blob = (local: Local, overrides: Record<string, unknown> = {}): string => {
  const { progress, ...rest } = overrides as { progress?: Record<string, unknown> };
  return JSON.stringify({
    lastImport: null,
    local,
    progress: {
      almanac: [],
      animalCosmetics: {},
      animals: {},
      cosmetics: [],
      mineFloor: 0,
      museum: [],
      renown: 0,
      spells: [],
      ...progress,
    },
    version: 3,
    worldState: { season: "spring", weather: "calm" },
    ...rest,
  });
};

const saveBytes = (
  date: number,
  playtime = 100,
  itemsAcquired?: string[],
): Uint8Array<ArrayBuffer> => {
  const entries: Record<string, object> = {
    gamedata: { date },
    header: { farm_name: "Rosewood", name: "Pat", playtime },
    info: {
      creation_version: { major: 1, minor: 0, patch: 8, pre: null },
      version: { major: 1, minor: 2, patch: 3 },
    },
    ...(itemsAcquired && {
      player: { farm_name: "Oakhill", items_acquired: itemsAcquired, name: "Bo" },
    }),
  };
  return buildSavBytes(entries);
};

const envelope = async (
  counter: number,
  save: Uint8Array<ArrayBuffer>,
  { fileName = FARM_FILE, key = KEY, version = 1 } = {},
): Promise<Extract<ReadResult, { kind: "envelope" }>> => {
  const plaintext = encodeSavePayload({ header: { fileName, modified: 1000 + counter }, save });
  const sealed = await sealEnvelope(await deriveFollowKeys(key), { counter, version }, plaintext);
  return { counter, envelope: sealed, kind: "envelope", version };
};

/** A `LockManager` granting one holder per name, in request order, honoring an abort. */
const queuedLocks = () => {
  const queues = new Map<string, (() => void)[]>();
  const held = new Set<string>();
  const pump = (name: string): void => {
    if (held.has(name)) {
      return;
    }
    queues.get(name)?.shift()?.();
  };
  const request = (
    name: string,
    ...args: [() => unknown] | [{ signal?: AbortSignal }, () => unknown]
  ): Promise<unknown> => {
    const [options, task] = args.length === 2 ? args : [{}, args[0]];
    const { promise, reject, resolve } = Promise.withResolvers<unknown>();
    const hold = async (): Promise<void> => {
      held.add(name);
      try {
        resolve(await task());
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      } finally {
        held.delete(name);
        pump(name);
      }
    };
    const run = (): void => {
      void hold();
    };
    const queue = queues.get(name) ?? [];
    queues.set(name, queue);
    queue.push(run);
    options.signal?.addEventListener("abort", () => {
      const index = queue.indexOf(run);
      if (index !== -1) {
        queue.splice(index, 1);
        reject(new DOMException("Aborted", "AbortError"));
      }
    });
    pump(name);
    return promise;
  };
  return { request } as unknown as LockManager;
};

/** The relay as a receiver sees it: its latest read, & a socket the test can push through. */
const fakeRelay = (initial?: ReadResult) => {
  let latest: ReadResult = initial ?? { kind: "empty" };
  const sockets: MailboxSubscriber[] = [];
  return {
    read: vi.fn<() => Promise<ReadResult>>(() => Promise.resolve(latest)),
    set(next: ReadResult) {
      latest = next;
    },
    sockets,
    subscribe: vi.fn<(_id: string, subscriber: MailboxSubscriber) => () => void>(
      (_id: string, subscriber: MailboxSubscriber) => {
        sockets.push(subscriber);
        return () => {
          sockets.splice(sockets.indexOf(subscriber), 1);
        };
      },
    ),
  };
};

const untilStatus = async (
  receiver: Receiver,
  predicate: (status: ReceiverStatus) => boolean,
  timeout = 1000,
): Promise<ReceiverStatus> => {
  await vi.waitFor(
    () => {
      expect(receiver.status).toSatisfy(predicate);
    },
    { interval: 5, timeout },
  );
  return receiver.status;
};

const untilKind = async (receiver: Receiver, kind: ReceiverStatus["kind"], timeout = 1000) =>
  untilStatus(receiver, (status) => status.kind === kind, timeout);

/**
 * Gives work that must not happen time to show itself. A test expecting nothing has no completion
 * signal to await, so this waits as long as hashing, decrypting, & the fake locks need. It can only
 * hide a regression, never fail a correct receiver.
 */
const settle = async (): Promise<void> => {
  await delay(40);
};

const file = (bytes: Uint8Array<ArrayBuffer>): File =>
  new File([bytes], FARM_FILE, { lastModified: 2000 });

const saveFile = (...save: Parameters<typeof saveBytes>): File => file(saveBytes(...save));

/** A readable blob as the store itself would serialize it, so counted writes are only the test's. */
const canonical = (json: string): string => {
  const read = readProgressBlob(json, "repair");
  return read.kind === "ok" ? serializeStoredProgress(read.loaded, read.loaded.local) : json;
};

/** Opens channels that hear each other, as one browser's tabs do. */
const linkedChannels = (defer = false): (() => BroadcastChannel) => {
  type Listener = (event: { data: unknown }) => void;
  const listeners = new Set<Listener>();
  return () => {
    const own = new Set<Listener>();
    return {
      addEventListener: (_type: string, listener: Listener) => {
        own.add(listener);
        listeners.add(listener);
      },
      close: () => {
        for (const listener of own) {
          listeners.delete(listener);
        }
      },
      postMessage: (data: unknown) => {
        const deliver = (listener: Listener): void => {
          if (own.has(listener)) {
            return;
          }
          if (defer) {
            queueMicrotask(() => {
              listener({ data });
            });
          } else {
            listener({ data });
          }
        };
        for (const listener of listeners) {
          deliver(listener);
        }
      },
      removeEventListener: (_type: string, listener: Listener) => {
        own.delete(listener);
        listeners.delete(listener);
      },
    } as unknown as BroadcastChannel;
  };
};

const open: Receiver[] = [];

const hydrateUserState = async () => {
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
  return userState;
};

const load = async (
  initial: string,
  relay: ReturnType<typeof fakeRelay>,
  options: ReceiverOptions = {},
) => {
  vi.stubGlobal("localStorage", memoryStorage({ [PROGRESS_KEY]: canonical(initial) }));
  const locks = options.locks?.() ?? queuedLocks();
  vi.stubGlobal("navigator", { locks });
  const userState = await hydrateUserState();
  const { createReceiver } = await import("#lib/sync/receiver.js");
  const statuses: ReceiverStatus[] = [];
  const tells: SyncTell[] = [];
  const make = (overrides: ReceiverOptions = {}): Receiver => {
    const receiver = createReceiver({
      channel: () => {},
      locks: () => locks,
      onstatus: (status) => {
        statuses.push(status);
      },
      ontell: (tell) => {
        tells.push(tell);
      },
      read: relay.read,
      subscribe: relay.subscribe,
      ...options,
      ...overrides,
    });
    open.push(receiver);
    return receiver;
  };
  const receiver = make();
  return { locks, make, receiver, statuses, tells, userState };
};

type TestStore = Awaited<ReturnType<typeof load>>["userState"];

const stored = (): {
  lastImport: { farmName: null | string } | null;
  local: Local;
  progress: { reachedSeason?: string };
  worldState: { season: string; weather: string };
} => JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "null") as ReturnType<typeof stored>;

/** No receipt, no freshness, & none of the fixture save's progress. */
/** What applying a save would have changed. */
const appliedChanges = () => {
  const { local, progress } = stored();
  return {
    freshness: local.syncFreshness,
    receipt: local.syncReceipt,
    season: progress.reachedSeason ?? "spring",
  };
};

const NOTHING_APPLIED = { freshness: undefined, receipt: undefined, season: "spring" };

const originalRead = (relay: ReturnType<typeof fakeRelay>) =>
  relay.read.getMockImplementation() ?? (() => Promise.resolve({ kind: "empty" } as const));

const countWrites = (): { count: () => number } => {
  const storage = localStorage;
  const setItem = storage.setItem.bind(storage);
  let writes = 0;
  storage.setItem = (name, value) => {
    if (name === PROGRESS_KEY) {
      writes++;
    }
    setItem(name, value);
  };
  return { count: () => writes };
};

const askedKinds = (status: ReceiverStatus): string[] =>
  status.kind === "asking" ? status.questions.map(({ kind }) => kind) : [];

const questionId = (status: ReceiverStatus): string => {
  if (status.kind !== "asking") {
    throw new Error(`Not asking: ${status.kind}`);
  }
  return status.questions[0].id;
};

const startAndWait = async (receiver: Receiver, kind: ReceiverStatus["kind"]) => {
  receiver.start();
  await untilKind(receiver, kind);
};

const refreshFromRelay = async (
  receiver: Receiver,
  relay: ReturnType<typeof fakeRelay>,
  step: { result: ReadResult; status: ReceiverStatus["kind"] },
) => {
  relay.set(step.result);
  receiver.refresh();
  await untilKind(receiver, step.status);
};

const isAskingOrCurrent = (status: ReceiverStatus) =>
  status.kind === "asking" || status.kind === "up-to-date";

const startAndConfirmFarm = async (receiver: Receiver) => {
  receiver.start();
  await untilStatus(receiver, isAskingOrCurrent);
  if (receiver.status.kind === "asking") {
    await receiver.answer(questionId(receiver.status), "new-farm");
  }
};

const rewriteOnAnotherTab = () => {
  const current = localStorage.getItem(PROGRESS_KEY);
  localStorage.setItem(PROGRESS_KEY, `${current ?? ""} `);
};

const answerIfQueued = (receiver: Receiver, asked: string, queued: boolean) =>
  queued ? receiver.answer(asked, "keep") : Promise.resolve();

const setUp = () => {
  vi.useRealTimers();
  open.length = 0;
};

const tearDown = async () => {
  for (const receiver of open) {
    receiver.stop();
  }
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  userState.resetAll();
  // Each test's store ends as a page does. A pending auto-save would otherwise run against the next
  // test's storage, as if another tab had written it.
  globalThis.dispatchEvent(new Event("pagehide"));
  vi.unstubAllGlobals();
};

/** The IDs published for the save holding `keptId`, which also holds what must be redacted. */
const publishedIdsBeside = async (keptId: string): Promise<readonly string[]> => {
  let ids: readonly string[] | undefined;
  await vi.waitFor(() => {
    ids = syncDiagnostics
      .snapshot("build", "manual")
      .events.flatMap(({ unknownFields }) => unknownFields)
      .find(({ field, ids: found }) => field === "almanac" && found.includes(keptId))?.ids;

    expect(ids).toBeDefined();
  });
  return ids ?? [];
};
const OUTGOING_IMPORT = {
  farmName: "Old Pines",
  identity: { creationVersion: null, saveNumber: "2468013579" },
  importedAt: 1,
  playerName: "Priya",
};

const diagnosticDeadline = () => {
  const late = Promise.withResolvers<string>();
  const timer = setTimeout(() => {
    late.resolve("timed-out");
  }, 500);
  return { late, timer };
};

const stallDiagnostics = () => {
  const recorded = Promise.withResolvers<void>();
  const diagnostics = vi.spyOn(syncDiagnostics, "record").mockReturnValue(recorded.promise);
  return { diagnostics, recorded };
};

const readAppliedDiagnostic = async () => {
  await vi.waitFor(() => {
    expect(
      syncDiagnostics
        .snapshot("build-137", "following")
        .events.some((event) => event.outcome === "applied"),
    ).toBe(true);
  });
  const log = syncDiagnostics.snapshot("build-137", "following");
  const applied = log.events.findLast((event) => event.outcome === "applied");
  return { applied, log };
};

const expectPrivateDetailsRedacted = async (log: ReturnType<typeof syncDiagnostics.snapshot>) => {
  const payload = JSON.stringify(log);
  for (const secret of ["Rosewood", "Pat", "1315159680", KEY, await mailboxIdFor(KEY)]) {
    expect(payload).not.toContain(secret);
  }

  expect(payload).not.toContain('"playtime":');
};

describe("receiver diagnostics & redaction", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("does not wait for diagnostic hashing to finish before reporting an applied save", async () => {
    const { recorded, diagnostics } = stallDiagnostics();
    const { receiver } = await load(blob({ syncLane: { kind: "computer" } }), fakeRelay());
    const { late, timer } = diagnosticDeadline();
    try {
      const result = await Promise.race([receiver.applyLocalSave(saveFile(SEASON)), late.promise]);

      expect(result).toBe("applied");
      expect(receiver.status.kind).toBe("up-to-date");
    } finally {
      clearTimeout(timer);
      recorded.resolve();
      diagnostics.mockRestore();
    }
  });

  it("records received saves from the real apply path without names or relay credentials", async () => {
    const relay = fakeRelay(await envelope(1, saveBytes(SEASON, 137)));
    const { receiver } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndConfirmFarm(receiver);
    const { log, applied } = await readAppliedDiagnostic();

    expect(applied).toMatchObject({ gameVersion: "1.2.3" });
    expect(applied?.farmHash).toMatch(/^[a-f0-9]{64}$/u);

    await expectPrivateDetailsRedacted(log);
  });

  it("redacts a follower's names & credentials from unknown IDs", async () => {
    const mailbox = await mailboxIdFor(KEY);
    const relay = fakeRelay(
      await envelope(
        1,
        saveBytes(SEASON, 137, [
          "kept_id",
          "old_pines",
          "2468013579",
          "priya_note",
          KEY,
          mailbox,
          "rosewood_x",
          "pat_note",
          "bo",
          "oakhill_x",
        ]),
      ),
    );
    const { receiver } = await load(
      blob({ syncLane: FOLLOWING }, { lastImport: OUTGOING_IMPORT }),
      relay,
    );
    await startAndConfirmFarm(receiver);

    await expect(publishedIdsBeside("kept_id")).resolves.toStrictEqual(["kept_id", "[redacted]"]);
  });

  it("redacts a computer's names & credentials from unknown IDs", async () => {
    const TOKEN = "HxwbGhkYFxYVFBMSERAPDg0MCwoJCAcGBQQDAgEAAAA";
    const mailbox = await mailboxIdFor(KEY);
    const { receiver } = await load(
      blob(
        { syncLane: { code: { key: KEY, token: TOKEN }, kind: "computer" } },
        {
          lastImport: OUTGOING_IMPORT,
        },
      ),
      fakeRelay(),
    );
    await receiver.applyLocalSave(
      file(
        saveBytes(SEASON, 137, [
          "kept_pc_id",
          "old_pines",
          "priya_note",
          "2468013579",
          KEY,
          TOKEN,
          mailbox,
        ]),
      ),
    );

    await expect(publishedIdsBeside("kept_pc_id")).resolves.toStrictEqual([
      "kept_pc_id",
      "[redacted]",
    ]);
  });
});

const startWaitingTab = async (
  make: Awaited<ReturnType<typeof load>>["make"],
  relay: ReturnType<typeof fakeRelay>,
) => {
  const second = make();
  second.start();
  second.update();
  await settle();

  expect(relay.read).toHaveBeenCalledTimes(1);
  expect(relay.subscribe).toHaveBeenCalledTimes(1);

  return second;
};

const handOffReceiver = async (
  receiver: Receiver,
  second: Receiver,
  relay: ReturnType<typeof fakeRelay>,
) => {
  receiver.stop();
  await vi.waitFor(() => {
    expect(relay.read).toHaveBeenCalledTimes(2);
  });
  await untilKind(second, "waiting");
};

describe("receiver leadership", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("only the lock's holder reads, & a queued tab takes over when it goes", async () => {
    const relay = fakeRelay({ kind: "empty" });
    const { make, receiver } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "waiting");

    expect(relay.read).toHaveBeenCalledTimes(1);

    const second = await startWaitingTab(make, relay);
    await handOffReceiver(receiver, second, relay);

    expect(second.status.kind).toBe("waiting");
  });

  it("never leads without Web Locks, so it never reads or applies", async () => {
    const relay = fakeRelay(await envelope(1, saveBytes(SEASON)));
    const before = blob({ syncLane: FOLLOWING });
    const { make } = await load(before, relay);
    const lockless = make({ locks: () => {} });
    lockless.start();
    lockless.update();
    await settle();

    expect(relay.read).not.toHaveBeenCalled();

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
  });

  it("does nothing while tracking by hand", async () => {
    const relay = fakeRelay();
    const { receiver } = await load(blob({}), relay);
    receiver.start();
    await settle();

    expect(relay.read).not.toHaveBeenCalled();
    expect(relay.subscribe).not.toHaveBeenCalled();
    expect(receiver.status.kind).toBe("idle");
  });
});

const expectLiveSaveAndReceipt = (userState: TestStore) => {
  expect(userState.syncReceipt?.counter).toBe(4);
  expect(userState.state.progress.reachedSeason).toBe("summer");
  expect(userState.state.lastImport?.farmName).toBe("Rosewood");
};

const expectStoredSaveAndReceipt = async () => {
  const { local, progress, worldState } = stored();

  expect(progress.reachedSeason).toBe("summer");
  expect(worldState).toStrictEqual({
    day: 14,
    saveDate: { day: 14, season: "summer", year: 1 },
    season: "summer",
    weather: "calm",
    year: 1,
  });
  expect(local.syncReceipt).toStrictEqual({
    counter: 4,
    hash: expect.stringMatching(/^[\w-]{43}$/u) as string,
    mailboxId: await mailboxIdFor(KEY),
  });
  expect(local.syncFreshness).toStrictEqual({
    gameDate: { day: 14, season: "summer", year: 1 },
    gaps: [],
    modified: 1004,
  });
};

describe("applied saves & receipts", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("lands the save, the receipt, & freshness in one write", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON + 13 * GAME_DAY)));
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    const writes = countWrites();
    await startAndWait(receiver, "up-to-date");

    expect(writes.count()).toBe(1);
    expect(receiver.status.kind).toBe("up-to-date");

    await expectStoredSaveAndReceipt();
    expectLiveSaveAndReceipt(userState);

    // A later auto-save finds nothing left to write.
    await delay(350);

    expect(writes.count()).toBe(1);
  });

  it("keeps a backup out of the receipt: a backup never carries it", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "up-to-date");

    expect(userState.exportBackup()).not.toContain("syncReceipt");
    expect(userState.exportBackup()).not.toContain("syncFreshness");
  });

  it("applies the latest envelope again after a crash before the write", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    // The envelope arrived last time, but the write never landed: no receipt.
    const { receiver } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "up-to-date");

    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
  });

  it("skips the envelope by its receipt after a crash after the write", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const mailboxId = await mailboxIdFor(KEY);
    const receipt = { counter: 4, hash: "h".repeat(43), mailboxId };
    const before = blob({ syncLane: FOLLOWING, syncReceipt: receipt });
    const { receiver } = await load(before, relay);
    const writes = countWrites();
    await startAndWait(receiver, "up-to-date");

    expect(writes.count()).toBe(0);
    expect(receiver.status.kind).toBe("up-to-date");
  });

  it("skips a lower counter from the same mailbox, & applies a higher one", async () => {
    const mailboxId = await mailboxIdFor(KEY);
    const receipt = { counter: 4, hash: "h".repeat(43), mailboxId };
    const relay = fakeRelay(await envelope(3, saveBytes(SEASON)));
    const { receiver } = await load(blob({ syncLane: FOLLOWING, syncReceipt: receipt }), relay);
    await startAndWait(receiver, "up-to-date");

    expect(stored().local.syncReceipt).toStrictEqual(receipt);

    relay.sockets[0].onpush(await envelope(5, saveBytes(SEASON)));
    await vi.waitFor(() => {
      expect(stored().local.syncReceipt).toMatchObject({ counter: 5 });
    });
  });

  it("applies a new code's envelopes whatever their counter", async () => {
    const receipt = { counter: 40, hash: "h".repeat(43), mailboxId: "A".repeat(22) };
    const relay = fakeRelay(await envelope(1, saveBytes(SEASON)));
    const { receiver } = await load(blob({ syncLane: FOLLOWING, syncReceipt: receipt }), relay);
    await startAndWait(receiver, "up-to-date");

    expect(stored().local.syncReceipt).toMatchObject({
      counter: 1,
      mailboxId: await mailboxIdFor(KEY),
    });
  });
});

const resetAndWaitForReapply = async (
  receiver: Receiver,
  statuses: ReceiverStatus[],
  userState: TestStore,
) => {
  receiver.update();
  const statusCount = statuses.length;
  userState.resetProgress();
  receiver.update();
  await vi.waitFor(() => {
    expect(statuses.slice(statusCount)).toContainEqual({ kind: "up-to-date" });
  });
};

describe("applying after a lane change or reset", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("moves to the new mailbox when the followed code changes", async () => {
    const relay = fakeRelay({ kind: "empty" });
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "waiting");
    relay.set(await envelope(1, saveBytes(SEASON), { key: OTHER_KEY }));
    await userState.switchFollowKey(OTHER_KEY);
    receiver.update();
    await untilKind(receiver, "up-to-date");

    expect(relay.subscribe.mock.calls.at(-1)?.[0]).toBe(await mailboxIdFor(OTHER_KEY));
    expect(stored().local.syncReceipt).toMatchObject({
      counter: 1,
      mailboxId: await mailboxIdFor(OTHER_KEY),
    });
  });

  it("applies the latest save again after a reset removes the receipt", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, statuses, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "up-to-date");
    await resetAndWaitForReapply(receiver, statuses, userState);

    expect(userState.syncLane).toStrictEqual(FOLLOWING);
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
    expect(userState.state.progress.reachedSeason).toBe("summer");
  });

  it("refuses a save for a lane that stopped while it was read", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    const read = originalRead(relay);
    let queuedBarrier: ReturnType<Receiver["applyLocalSave"]> | undefined;
    relay.read.mockImplementationOnce(async () => {
      await userState.stopSyncing();
      queuedBarrier = receiver.applyLocalSave(saveFile(SEASON));
      return read();
    });
    receiver.start();
    await vi.waitFor(() => {
      expect(queuedBarrier).toBeDefined();
    });

    await expect(queuedBarrier).resolves.toBe("stale");
    expect({
      syncLane: userState.syncLane,
      syncReceipt: userState.syncReceipt,
    }).toStrictEqual({
      syncLane: undefined,
      syncReceipt: undefined,
    });
    expect(localStorage.getItem(PROGRESS_KEY)).not.toContain("syncReceipt");
  });
});

const pushWhileNewerProgressIsStored = async (
  relay: ReturnType<typeof fakeRelay>,
  userState: TestStore,
) => {
  const newer = blob({ syncLane: FOLLOWING }, { version: 99 });
  localStorage.setItem(PROGRESS_KEY, newer);
  relay.sockets[0].onpush(await envelope(4, saveBytes(SEASON)));
  await vi.waitFor(() => {
    expect(userState.syncBlocked).toBe(true);
  });
  return newer;
};

const resumeAfterNewerProgressIsCleared = async (
  relay: ReturnType<typeof fakeRelay>,
  receiver: Receiver,
  userState: TestStore,
) => {
  // The newer data is gone, so the store resumes & the receiver listens again.
  relay.set(await envelope(5, saveBytes(SEASON)));
  localStorage.setItem(PROGRESS_KEY, canonical(blob({ syncLane: FOLLOWING })));
  userState.loadFromStorage();
  receiver.update();
  await untilKind(receiver, "up-to-date");
};

const startWithNewerProgress = async () => {
  const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
  const newer = blob({ syncLane: FOLLOWING }, { version: 99 });
  const { receiver, userState } = await load(newer, relay);
  const writes = countWrites();
  receiver.start();
  await settle();
  return { newer, receiver, relay, userState, writes };
};

const expectReceiverBlocksNewerProgress = (
  receiver: Receiver,
  relay: ReturnType<typeof fakeRelay>,
  snapshot: { newer: string; userState: TestStore },
) => {
  const { newer, userState } = snapshot;

  expect(localStorage.getItem(PROGRESS_KEY)).toBe(newer);
  expect(userState.syncBlocked).toBe(true);

  receiver.update();

  expect(receiver.status.kind).toBe("blocked");
  expect(relay.sockets).toHaveLength(0);
};

describe("a store it must not touch", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("never applies after loading a newer build's data, & leaves the blob alone", async () => {
    const { newer, receiver, relay, userState, writes } = await startWithNewerProgress();

    expect(relay.read).not.toHaveBeenCalled();
    expect(writes.count()).toBe(0);
    expect(localStorage.getItem(PROGRESS_KEY)).toBe(newer);
    // Its lane is in a blob this build can't read, so the persistence warning speaks for it.
    expect({
      blocked: userState.syncBlocked,
      lane: userState.syncLane,
      status: receiver.status.kind,
    }).toStrictEqual({ blocked: true, lane: undefined, status: "idle" });
  });

  it("never applies after loading quarantined data, & never takes import's way out", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load("{not json", relay);
    receiver.start();
    await settle();

    expect(localStorage.getItem(PROGRESS_KEY)).toBe("{not json");
    expect(userState.persistenceFailureKind).toBe("unreadable");
    expect(userState.syncBlocked).toBe(true);
    expect(relay.read).not.toHaveBeenCalled();
    expect(receiver.status.kind).toBe("idle");
  });

  it("refuses when another tab left unreadable data since this one last read", async () => {
    const relay = fakeRelay();
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "waiting");
    localStorage.setItem(PROGRESS_KEY, "{not json");
    relay.sockets[0].onpush(await envelope(4, saveBytes(SEASON)));
    await untilKind(receiver, "blocked");

    expect(localStorage.getItem(PROGRESS_KEY)).toBe("{not json");
    expect(localStorage.getItem(QUARANTINE_STORAGE_KEY)).toBe("{not json");
    expect(userState.syncBlocked).toBe(true);
    expect(receiver.status.kind).toBe("blocked");
  });

  it("stops at the newer-data state a newer tab wrote, & resumes when it clears", async () => {
    const relay = fakeRelay();
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "waiting");
    const newer = await pushWhileNewerProgressIsStored(relay, userState);
    expectReceiverBlocksNewerProgress(receiver, relay, { newer, userState });
    await resumeAfterNewerProgressIsCleared(relay, receiver, userState);

    expect(receiver.status.kind).toBe("up-to-date");
    expect(stored().local.syncReceipt).toMatchObject({ counter: 5 });
  });
});

const closeSocketAndAdvanceToBeforeRetry = async (relay: ReturnType<typeof fakeRelay>) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const [socket] = relay.sockets;
  relay.sockets.splice(0, 1);
  socket.onclose();
  await vi.advanceTimersByTimeAsync(4000);
};

describe("a save it can't use", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  const before = blob({ syncLane: FOLLOWING });

  it.each([
    { kind: "update-computer", version: 0 },
    { kind: "update-here", version: 2 },
  ] as const)(
    "shows $kind for envelope version $version & keeps progress",
    async ({ kind, version }) => {
      const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { version }));
      const { receiver } = await load(before, relay);
      await startAndWait(receiver, kind);

      expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
    },
  );

  it("shows unreadable for a save this build can't read, keeps progress, & waits", async () => {
    const garbage = Uint8Array.from([1, 2, 3, 4]);
    const relay = fakeRelay(await envelope(4, garbage));
    const { receiver } = await load(before, relay);
    await startAndWait(receiver, "unreadable");

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);

    relay.sockets[0].onpush(await envelope(5, saveBytes(SEASON)));
    await untilKind(receiver, "up-to-date");
  });

  it("shows unreadable for a tampered envelope", async () => {
    const good = await envelope(4, saveBytes(SEASON));
    const relay = fakeRelay({ ...good, counter: 5 });
    const { receiver } = await load(before, relay);
    await startAndWait(receiver, "unreadable");

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
  });

  it("reports a retired code & stops listening", async () => {
    const relay = fakeRelay({ kind: "empty" });
    const { receiver } = await load(before, relay);
    await startAndWait(receiver, "waiting");
    relay.sockets[0].onpush({ kind: "retired" });
    await untilKind(receiver, "retired");

    expect(relay.sockets).toHaveLength(0);

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
  });

  it("treats a mailbox that's gone like a retired code", async () => {
    const relay = fakeRelay({ kind: "absent" });
    const { receiver } = await load(before, relay);
    await startAndWait(receiver, "retired");

    expect(relay.sockets).toHaveLength(0);

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
  });

  it.each(["paused", "unreachable"] as const)("reports %s & changes nothing", async (kind) => {
    const relay = fakeRelay({ kind });
    const { receiver } = await load(before, relay);
    await startAndWait(receiver, kind);

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
  });

  it("retries a socket that closes, reading again", async () => {
    const relay = fakeRelay({ kind: "empty" });
    const { receiver } = await load(before, relay);
    receiver.start();
    await vi.waitFor(() => {
      expect(relay.read).toHaveBeenCalledTimes(1);
    });
    await closeSocketAndAdvanceToBeforeRetry(relay);

    expect(relay.read).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1100);

    expect(relay.read).toHaveBeenCalledTimes(2);
    expect(relay.sockets).toHaveLength(1);
  });
});

const LAST_IMPORT = {
  farmName: "Rosewood",
  identity: { creationVersion: null, saveNumber: "1315159680" },
  importedAt: 1,
  playerName: "Pat",
};

const SUMMER_BLOB = blob(
  { syncLane: FOLLOWING },
  {
    lastImport: LAST_IMPORT,
    progress: {
      lastSavePlaytime: 50,
      provenance: { reachedSeason: { playtime: 50, source: "save" } },
      reachedSeason: "fall",
    },
  },
);

const expectPendingFactsQuestion = (receiver: Receiver, writes: ReturnType<typeof countWrites>) => {
  expect(askedKinds(receiver.status)).toStrictEqual(["facts"]);
  expect(writes.count()).toBe(0);
  expect(stored().local.syncReceipt).toBeUndefined();
};

describe("answering progress questions", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("asks before lowering a level, writes nothing until answered, then writes once", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    const writes = countWrites();
    await startAndWait(receiver, "asking");
    expectPendingFactsQuestion(receiver, writes);

    await receiver.answer(questionId(receiver.status), "accept");

    expect(writes.count()).toBe(1);
    expect(receiver.status.kind).toBe("up-to-date");
    expect(userState.state.progress.reachedSeason).toBe("summer");
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
  });

  it("remembers “keep mine” & advances the receipt", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");
    await receiver.answer(questionId(receiver.status), "keep");

    expect(userState.state.progress.reachedSeason).toBe("fall");
    expect(userState.resolutionOf("reachedSeason")).toStrictEqual({ saveValue: "summer" });
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
  });

  it("asks again when progress changed while the question waited", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);

    userState.setReachedSeason("winter");
    await receiver.answer(asked, "accept");

    expect(receiver.status.kind).toBe("asking");
    expect(questionId(receiver.status)).not.toBe(asked);
    expect(userState.state.progress.reachedSeason).toBe("winter");
    expect(stored().local.syncReceipt).toBeUndefined();
  });

  it("settles against another tab's write, as an auto-save adopts it", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);

    // Unsaved here, then overtaken by another tab's write of the same progress.
    userState.setReachedSeason("winter");
    rewriteOnAnotherTab();
    await receiver.answer(asked, "accept");

    expect(receiver.status.kind).toBe("up-to-date");
    expect(userState.state.progress.reachedSeason).toBe("summer");
  });

  it("asks again when another tab's write changed what it was about", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);

    localStorage.setItem(
      PROGRESS_KEY,
      blob(
        { syncLane: FOLLOWING },
        {
          lastImport: LAST_IMPORT,
          progress: {
            lastSavePlaytime: 50,
            provenance: { reachedSeason: { playtime: 50, source: "save" } },
            reachedSeason: "winter",
          },
        },
      ),
    );
    await receiver.answer(asked, "accept");

    expect(askedKinds(receiver.status)).toStrictEqual(["facts"]);
    expect(questionId(receiver.status)).not.toBe(asked);
    expect(userState.state.progress.reachedSeason).toBe("winter");
  });
});

describe("questions after new saves & reloads", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("replaces the save a question was about when a newer one arrives", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");
    relay.sockets[0].onpush(await envelope(5, saveBytes(2 * SEASON + GAME_DAY)));
    await untilKind(receiver, "up-to-date");

    expect(receiver.status).toStrictEqual({ kind: "up-to-date" });
    expect(userState.state.progress.reachedSeason).toBe("fall");
    expect(stored().local.syncReceipt).toMatchObject({ counter: 5 });
  });

  it("asks the same question after a reload, since nothing was written", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { make, receiver } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);
    receiver.stop();

    const reopened = make();
    await startAndWait(reopened, "asking");

    expect(questionId(reopened.status)).toBe(asked);
  });

  it("asks whether unidentified progress is this farm, first", async () => {
    const unidentified = blob({ syncLane: FOLLOWING }, { progress: { renown: 3 } });
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, tells, userState } = await load(unidentified, relay);
    await startAndWait(receiver, "asking");

    expect(askedKinds(receiver.status)).toStrictEqual(["farm"]);

    await receiver.answer(questionId(receiver.status), "same-farm");

    expect(receiver.status.kind).toBe("up-to-date");
    expect(userState.state.progress.renown).toBe(3);
    expect(userState.state.lastImport?.identity.saveNumber).toBe("1315159680");
    expect(tells).toStrictEqual([]);
  });

  it("asks before rolling back to an older save", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(2 * SEASON, 10)));
    const { receiver, userState } = await load(SUMMER_BLOB, relay);
    await startAndWait(receiver, "asking");

    expect(askedKinds(receiver.status)).toStrictEqual(["older-save"]);

    await receiver.answer(questionId(receiver.status), "keep");

    expect(receiver.status.kind).toBe("up-to-date");
    expect({
      playtime: userState.lastSavePlaytime,
      season: userState.state.worldState.season,
    }).toStrictEqual({ playtime: 50, season: "spring" });
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
    expect(userState.state.lastImport?.identity.saveNumber).toBe("1315159680");
  });
});

const startLeaderAndFollower = async (make: Awaited<ReturnType<typeof load>>["make"]) => {
  const leader = make();
  const other = make();
  await startAndWait(leader, "asking");
  await startAndWait(other, "asking");
  return { leader, other };
};

describe("manual edits & answers across tabs", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("tells when a newer save replaces a manual edit", async () => {
    const mine = blob(
      { syncLane: FOLLOWING },
      {
        lastImport: LAST_IMPORT,
        progress: {
          lastSavePlaytime: 50,
          provenance: { reachedSeason: { playtime: 50, source: "manual" } },
          reachedSeason: "summer",
        },
      },
    );
    const relay = fakeRelay(await envelope(4, saveBytes(2 * SEASON, 100)));
    const { receiver, tells } = await load(mine, relay);
    receiver.start();
    await vi.waitFor(() => {
      expect(tells).toStrictEqual([{ applied: true, kept: false }]);
    });
  });

  it("tells when a manual edit outlasts the save", async () => {
    const mine = blob(
      { syncLane: FOLLOWING },
      {
        lastImport: LAST_IMPORT,
        progress: {
          lastSavePlaytime: 100,
          provenance: { reachedSeason: { playtime: 100, source: "manual" } },
          reachedSeason: "summer",
        },
      },
    );
    const relay = fakeRelay(await envelope(4, saveBytes(2 * SEASON, 100)));
    const { receiver, tells, userState } = await load(mine, relay);
    receiver.start();
    await vi.waitFor(() => {
      expect(tells).toStrictEqual([{ applied: false, kept: true }]);
    });

    expect(userState.state.progress.reachedSeason).toBe("summer");
  });

  it("forwards an answer from a tab that isn't leading to the one that is", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { make, userState } = await load(SUMMER_BLOB, relay, { channel: linkedChannels() });
    const { leader, other } = await startLeaderAndFollower(make);

    expect(leader.status.kind).toBe("asking");
    expect(other.status.kind).toBe("asking");

    await other.answer(questionId(other.status), "accept");
    await untilKind(leader, "up-to-date");
    await untilKind(other, "up-to-date");

    expect(other.status.kind).toBe("up-to-date");
    expect(userState.state.progress.reachedSeason).toBe("summer");
  });
});

const TRACKED = {
  lastImport: {
    farmName: "Rosewood",
    identity: { creationVersion: null, saveNumber: "1315159680" },
    importedAt: 1,
    playerName: "Pat",
  },
  progress: { renown: 3 },
};

const earlier = {
  backup: JSON.parse(blob({})) as unknown,
  farmName: "Old Acres",
  savedAt: 5,
};

const replaceBackupAndAnswerStaleQuestion = async (
  receiver: Receiver,
  asked: string,
  labels: Pick<typeof earlier, "farmName" | "savedAt">,
) => {
  const replacement = {
    backup: JSON.parse(blob({}, { progress: { renown: 12 } })) as unknown,
    ...labels,
  };
  // Another tab's write, whose storage event has not reached this one.
  const changed = readStored(localStorage, PROGRESS_KEY) as { local: Local };
  changed.local.farmSwitchBackup = replacement;
  const before = JSON.stringify(changed);
  localStorage.setItem(PROGRESS_KEY, before);
  await receiver.answer(asked, "accept");
  return { before, replacement };
};

const expectChangedBackupQuestion = (
  receiver: Receiver,
  userState: TestStore,
  change: { asked: string } & Awaited<ReturnType<typeof replaceBackupAndAnswerStaleQuestion>>,
) => {
  const { asked, before, replacement } = change;

  expect(receiver.status).toMatchObject({
    kind: "asking",
    questions: [
      { farmName: replacement.farmName, kind: "replace-backup", savedAt: replacement.savedAt },
    ],
  });

  const nextQuestion = questionId(receiver.status);

  expect(nextQuestion).not.toBe(asked);
  expect(localStorage.getItem(PROGRESS_KEY)).toBe(before);
  expect(userState.farmSwitchBackup?.backup.progress.renown).toBe(12);
  expect(stored().local.syncReceipt).toBeUndefined();

  return nextQuestion;
};

const answerUpdatedBackupQuestion = async (
  receiver: Receiver,
  nextQuestion: string,
  userState: TestStore,
) => {
  // The new question stays stable until its effect changes, and its own answer can apply.
  receiver.refresh();
  await settle();

  expect(questionId(receiver.status)).toBe(nextQuestion);

  await receiver.answer(nextQuestion, "accept");

  expect(receiver.status.kind).toBe("up-to-date");
  expect(userState.farmSwitchBackup?.farmName).toBe("Rosewood");
  expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
};

describe("clock & household after switching farms", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("keeps the current weather when the new farm's save can't say it", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { fileName: OTHER_FARM_FILE }));
    const { receiver, userState } = await load(
      blob(
        { syncLane: FOLLOWING },
        { ...TRACKED, worldState: { season: "spring", weather: "inclement" } },
      ),
      relay,
    );
    await startAndWait(receiver, "up-to-date");

    expect(userState.farmSwitchBackup?.farmName).toBe("Rosewood");
    expect(userState.state.worldState).toStrictEqual({
      day: 1,
      saveDate: { day: 1, season: "summer", year: 1 },
      season: "summer",
      weather: "inclement",
      year: 1,
    });
  });

  it("does not carry over the old farm's day when the new save is undated", async () => {
    const relay = fakeRelay(
      await envelope(4, saveBytes(Number.NaN), { fileName: OTHER_FARM_FILE }),
    );
    const { receiver } = await load(
      blob(
        { syncLane: FOLLOWING },
        { ...TRACKED, worldState: { day: 17, season: "spring", weather: "inclement" } },
      ),
      relay,
    );
    await startAndWait(receiver, "up-to-date");

    const { local, worldState } = stored();

    expect(worldState).toStrictEqual({ season: "spring", weather: "inclement" });
    expect(local.farmSwitchBackup).toMatchObject({ backup: { worldState: { day: 17 } } });
  });

  it.each([
    [true, { farmName: earlier.farmName, savedAt: earlier.savedAt }],
    [false, { farmName: "Other Acres", savedAt: 999 }],
  ] as const)(
    "asks again before replacing a changed backup, even with unchanged labels: %s (F14)",
    async (_sameLabels, labels) => {
      const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { fileName: OTHER_FARM_FILE }));
      const { receiver, userState } = await load(
        blob({ farmSwitchBackup: earlier, syncLane: FOLLOWING }, TRACKED),
        relay,
      );
      await startAndWait(receiver, "asking");

      expect(receiver.status).toMatchObject({
        kind: "asking",
        questions: [{ farmName: "Old Acres", kind: "replace-backup", savedAt: 5 }],
      });

      const asked = questionId(receiver.status);
      const { replacement, before } = await replaceBackupAndAnswerStaleQuestion(
        receiver,
        asked,
        labels,
      );
      const nextQuestion = expectChangedBackupQuestion(receiver, userState, {
        asked,
        before,
        replacement,
      });
      await answerUpdatedBackupQuestion(receiver, nextQuestion, userState);
    },
  );
});

const expectOutgoingFarmRestores = (userState: TestStore) => {
  expect(userState.restoreFarmSwitchBackup()).toStrictEqual({ ok: true });
  expect(userState.state.progress.renown).toBe(3);
  expect(userState.syncLane).toStrictEqual(FOLLOWING);
};

const failProgressWrites = () => {
  const setItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (name, value) => {
    if (name === PROGRESS_KEY) {
      throw new Error("quota");
    }
    setItem(name, value);
  };
};

describe("farm switch confirmation & backups", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([false, true])(
    "leaves no already-shown tell held in a hidden follower, deferred channel: %s (F16)",
    async (defer) => {
      const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { fileName: OTHER_FARM_FILE }));
      const { make } = await load(blob({ syncLane: FOLLOWING }, TRACKED), relay, {
        channel: linkedChannels(defer),
      });
      const held: SyncTell[] = [];
      const received = vi.fn<(tell: SyncTell) => void>((tell) => {
        held.push(tell);
      });
      const leader: Receiver = make({
        ontell: () => {
          leader.tellsShown();
        },
      });
      const follower = make({
        ontell: received,
        ontellsshown: () => {
          held.length = 0;
        },
      });
      leader.start();
      follower.start();

      await vi.waitFor(() => {
        expect(received).toHaveBeenCalledExactlyOnceWith({
          applied: false,
          kept: false,
          switchedFrom: { farmName: "Rosewood" },
        });
      });

      expect(held).toStrictEqual([]);
    },
  );

  it("backs the outgoing farm up in the same write, & tells", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { fileName: OTHER_FARM_FILE }));
    const { receiver, tells, userState } = await load(
      blob({ syncLane: FOLLOWING }, TRACKED),
      relay,
    );
    const writes = countWrites();
    await startAndWait(receiver, "up-to-date");

    expect(writes.count()).toBe(1);
    expect(userState.state.progress.renown).toBe(0);
    expect(userState.farmSwitchBackup?.farmName).toBe("Rosewood");
    expect(tells).toStrictEqual([
      { applied: false, kept: false, switchedFrom: { farmName: "Rosewood" } },
    ]);
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });

    expectOutgoingFarmRestores(userState);
  });

  it("says so before replacing an existing backup", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { fileName: OTHER_FARM_FILE }));
    const { receiver, userState } = await load(
      blob({ farmSwitchBackup: earlier, syncLane: FOLLOWING }, TRACKED),
      relay,
    );
    await startAndWait(receiver, "asking");

    expect(receiver.status).toMatchObject({
      kind: "asking",
      questions: [{ farmName: "Old Acres", kind: "replace-backup", savedAt: 5 }],
    });
    expect(userState.farmSwitchBackup?.farmName).toBe("Old Acres");
    expect(userState.state.progress.renown).toBe(3);

    await receiver.answer(questionId(receiver.status), "accept");

    expect(receiver.status.kind).toBe("up-to-date");
    expect(userState.farmSwitchBackup?.farmName).toBe("Rosewood");
  });

  it("doesn't switch when the backup can't be written, & doesn't advance the receipt", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON), { fileName: OTHER_FARM_FILE }));
    const { receiver, userState } = await load(blob({ syncLane: FOLLOWING }, TRACKED), relay);
    const before = localStorage.getItem(PROGRESS_KEY);
    failProgressWrites();
    await startAndWait(receiver, "switch-failed");

    expect(receiver.status.kind).toBe("switch-failed");
    expect(userState.state.progress.renown).toBe(3);
    expect(localStorage.getItem(PROGRESS_KEY)).toBe(before);
  });
});

const computer = blob({ syncLane: { kind: "computer" } });

const askAboutOlderComputerSave = async () => {
  const { receiver, userState } = await load(computer, fakeRelay());
  receiver.start();
  const current = saveFile(2 * SEASON, 100);

  await expect(receiver.applyLocalSave(current)).resolves.toBe("applied");
  await expect(receiver.applyLocalSave(saveFile(SEASON, 10))).resolves.toBe("ask");

  const asked = questionId(receiver.status);
  return { asked, current, receiver, userState };
};

const expectStaleAnswerLeavesCurrentSave = async (
  snapshot: Awaited<ReturnType<typeof askAboutOlderComputerSave>>,
  before: null | string,
  writes: ReturnType<typeof countWrites>,
) => {
  const { asked, receiver, userState } = snapshot;
  await receiver.answer(asked, "accept");
  receiver.refresh();

  expect(receiver.status.kind).toBe("up-to-date");
  expect(userState.lastSavePlaytime).toBe(100);
  expect(userState.state.progress.reachedSeason).toBe("fall");
  expect(localStorage.getItem(PROGRESS_KEY)).toBe(before);
  expect(writes.count()).toBe(0);
};

const startComputerWithoutRelay = async () => {
  const relay = fakeRelay();
  const { receiver, userState } = await load(computer, relay);
  const writes = countWrites();
  receiver.start();
  await settle();

  expect(relay.subscribe).not.toHaveBeenCalled();

  return { receiver, userState, writes };
};

const expectFirstLocalSaveApplied = async (
  receiver: Receiver,
  userState: TestStore,
  writes: ReturnType<typeof countWrites>,
) => {
  await expect(receiver.applyLocalSave(saveFile(SEASON))).resolves.toBe("applied");
  expect(writes.count()).toBe(1);
  expect(userState.syncReceipt?.mailboxId).toBeUndefined();
  expect(userState.syncReceipt?.hash).toMatch(/^[\w-]{43}$/u);
};

describe("the computer's own saves", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([false, true])(
    "retires an obsolete question when the latest file matches the receipt, queued answer: %s (F15)",
    async (queuedAnswer) => {
      const snapshot = await askAboutOlderComputerSave();
      const { asked, current, receiver } = snapshot;
      const before = localStorage.getItem(PROGRESS_KEY);
      const writes = countWrites();
      const skipped = receiver.applyLocalSave(current);
      // An answer already queued behind the newest file cannot resurrect the old save either.
      const answering = answerIfQueued(receiver, asked, queuedAnswer);

      await expect(skipped).resolves.toBe("skipped");

      await answering;

      expect(receiver.status.kind).toBe("up-to-date");

      await expectStaleAnswerLeavesCurrentSave(snapshot, before, writes);
    },
  );

  it("applies without the relay, then skips by the save's hash", async () => {
    const { receiver, userState, writes } = await startComputerWithoutRelay();
    await expectFirstLocalSaveApplied(receiver, userState, writes);

    await expect(receiver.applyLocalSave(saveFile(SEASON))).resolves.toBe("skipped");
    expect(writes.count()).toBe(1);
    await expect(receiver.applyLocalSave(saveFile(2 * SEASON))).resolves.toBe("applied");
    expect(writes.count()).toBe(2);
  });

  it("reports a blocked store without throwing, so the courier can still upload", async () => {
    const newer = blob({ syncLane: { kind: "computer" } }, { version: 99 });
    const { receiver } = await load(newer, fakeRelay());

    await expect(receiver.applyLocalSave(saveFile(SEASON))).resolves.toBe("blocked");
    expect(localStorage.getItem(PROGRESS_KEY)).toBe(newer);
  });

  it("reports a save it can't read without throwing", async () => {
    const { receiver } = await load(computer, fakeRelay());
    const garbage = Uint8Array.from([1, 2, 3]);

    await expect(receiver.applyLocalSave(file(garbage))).resolves.toBe("unreadable");

    expect(appliedChanges()).toStrictEqual(NOTHING_APPLIED);
  });

  it("refuses a save once the lane has stopped", async () => {
    const { receiver } = await load(blob({}), fakeRelay());

    await expect(receiver.applyLocalSave(saveFile(SEASON))).resolves.toBe("stale");
  });
});

const ASKED_FARM_IMPORT = {
  farmName: "Rosewood",
  identity: { creationVersion: null, saveNumber: "1315159680" },
  importedAt: 1,
  playerName: "Pat",
};

const ASKS = blob(
  { syncLane: FOLLOWING },
  {
    lastImport: ASKED_FARM_IMPORT,
    progress: {
      lastSavePlaytime: 50,
      provenance: { reachedSeason: { playtime: 50, source: "save" } },
      reachedSeason: "fall",
    },
  },
);

const GARBAGE = Uint8Array.from([1, 2, 3, 4]);

const pushUnreadableThenValid = async (socket: ReturnType<typeof fakeRelay>["sockets"][number]) => {
  socket.onpush(await envelope(5, GARBAGE));
  socket.onpush(await envelope(6, saveBytes(2 * SEASON + GAME_DAY)));
};

describe("status changes during questions", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("says a save is unreadable again after a transient status (F1)", async () => {
    const unreadable = await envelope(4, GARBAGE);
    const relay = fakeRelay(unreadable);
    const { receiver } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "unreadable");

    expect(receiver.status.kind).toBe("unreadable");

    await refreshFromRelay(receiver, relay, {
      result: { kind: "unreachable" },
      status: "unreachable",
    });

    expect(receiver.status.kind).toBe("unreachable");

    await refreshFromRelay(receiver, relay, { result: unreadable, status: "unreadable" });

    expect(receiver.status.kind).toBe("unreadable");
  });

  it("keeps a question up when a newer save can't be read, then says so (F2)", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, statuses } = await load(ASKS, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);

    const statusCount = statuses.length;
    relay.sockets[0].onpush(await envelope(5, GARBAGE));
    await receiver.answer(asked, "accept");

    expect(statuses.slice(statusCount)).toStrictEqual([{ kind: "unreadable" }]);
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
    expect(receiver.status.kind).toBe("unreadable");
  });

  it("keeps a question up when a newer version arrives, then says so (F2)", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, statuses } = await load(ASKS, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);

    const statusCount = statuses.length;
    relay.sockets[0].onpush(await envelope(5, saveBytes(SEASON), { version: 2 }));
    await receiver.answer(asked, "accept");

    expect(statuses.slice(statusCount)).toStrictEqual([{ kind: "update-here" }]);
    expect(receiver.status.kind).toBe("update-here");
  });

  it("drops a newer save's trouble when a good one replaces it (F2)", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, statuses } = await load(ASKS, relay);
    await startAndWait(receiver, "asking");
    const [socket] = relay.sockets;
    const statusCount = statuses.length;
    await pushUnreadableThenValid(socket);
    await untilKind(receiver, "up-to-date");

    expect(statuses.slice(statusCount)).toStrictEqual([{ kind: "up-to-date" }]);
    expect(receiver.status.kind).toBe("up-to-date");
    expect(stored().local.syncReceipt).toMatchObject({ counter: 6 });
  });

  it("reports a retired code once a waiting question is answered (F3)", async () => {
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver, statuses } = await load(ASKS, relay);
    await startAndWait(receiver, "asking");
    const asked = questionId(receiver.status);
    const statusCount = statuses.length;
    relay.sockets[0].onpush({ kind: "retired" });
    await receiver.answer(asked, "accept");

    expect(statuses.slice(statusCount)).toStrictEqual([{ kind: "retired" }]);
    expect(receiver.status.kind).toBe("retired");
    expect(stored().local.syncReceipt).toMatchObject({ counter: 4 });
  });
});

const writeFarmBackupFromAnotherTab = (receipt: { counter: number; hash: string }) => {
  const farmSwitchBackup = {
    backup: JSON.parse(blob({})) as unknown,
    farmName: "Kept",
    savedAt: 5,
  };
  const syncPendingRetires = [{ mailboxId: "A".repeat(22), token: "t".repeat(43) }];
  // Another tab's write, whose storage event hasn't reached this one.
  localStorage.setItem(
    PROGRESS_KEY,
    canonical(
      blob({ farmSwitchBackup, syncLane: FOLLOWING, syncPendingRetires, syncReceipt: receipt }),
    ),
  );
  return syncPendingRetires;
};

const openTabsWithUnavailableRelay = async (make: Awaited<ReturnType<typeof load>>["make"]) => {
  const leader = make();
  const other = make();
  await startAndWait(leader, "unreachable");
  await startAndWait(other, "unreachable");
  return { leader, other };
};

const blockStorageWrites = () => {
  const setItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = () => {
    throw new Error("quota");
  };
  return setItem;
};

describe("receiver retries & farm identity", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("retries from a tab that isn't leading (F4)", async () => {
    const relay = fakeRelay({ kind: "unreachable" });
    const { make } = await load(blob({ syncLane: FOLLOWING }), relay, {
      channel: linkedChannels(),
    });
    const { leader, other } = await openTabsWithUnavailableRelay(make);

    expect(other.status.kind).toBe("unreachable");

    relay.set({ kind: "empty" });
    other.refresh();
    await vi.waitFor(() => {
      expect(relay.read).toHaveBeenCalledTimes(2);
    });
    await untilKind(leader, "waiting");
    await untilKind(other, "waiting");
  });

  it("names the save's farm on the farm question, not the stored one (F5)", async () => {
    const unidentified = blob({ syncLane: FOLLOWING }, { progress: { renown: 3 } });
    const relay = fakeRelay(await envelope(4, saveBytes(SEASON)));
    const { receiver } = await load(unidentified, relay);
    await startAndWait(receiver, "asking");

    expect(receiver.status).toMatchObject({
      kind: "asking",
      questions: [{ farmName: "Rosewood", kind: "farm" }],
    });
  });

  it("retries a computer's failed apply on request (F7)", async () => {
    const { receiver, userState } = await load(
      blob({ syncLane: { kind: "computer" } }),
      fakeRelay(),
    );
    receiver.start();
    const setItem = blockStorageWrites();

    await expect(receiver.applyLocalSave(saveFile(SEASON))).resolves.toBe("write-failed");
    expect(receiver.status.kind).toBe("write-failed");

    localStorage.setItem = setItem;
    receiver.refresh();
    await untilKind(receiver, "up-to-date");

    expect(receiver.status.kind).toBe("up-to-date");
    expect(userState.syncReceipt?.hash).toMatch(/^[\w-]{43}$/u);
  });

  it("keeps a backup another tab just wrote when this tab resets (F12)", async () => {
    const receipt = { counter: 4, hash: "h".repeat(43) };
    const { userState } = await load(
      blob({ syncLane: FOLLOWING, syncReceipt: receipt }),
      fakeRelay(),
    );
    const syncPendingRetires = writeFarmBackupFromAnotherTab(receipt);
    userState.resetProgress();
    await vi.waitFor(() => {
      expect(stored().local.syncReceipt).toBeUndefined();
    });
    const { local } = stored();

    expect({
      syncLane: local.syncLane,
      syncReceipt: local.syncReceipt,
    }).toStrictEqual({
      syncLane: FOLLOWING,
      syncReceipt: undefined,
    });
    expect(local.farmSwitchBackup).toMatchObject({ farmName: "Kept" });
    expect(local.syncPendingRetires).toStrictEqual(syncPendingRetires);
  });

  it("treats a read that throws as unreachable (F13)", async () => {
    const relay = fakeRelay();
    relay.read.mockRejectedValueOnce(new Error("body failed"));
    const { receiver } = await load(blob({ syncLane: FOLLOWING }), relay);
    await startAndWait(receiver, "unreachable");

    expect(receiver.status.kind).toBe("unreachable");
  });
});
