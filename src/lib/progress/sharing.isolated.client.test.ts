import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FollowKey } from "#lib/sync/follow/codes.js";
import { sealEnvelope } from "#lib/sync/follow/envelope.js";
import { deriveFollowKeys, mailboxIdFor } from "#lib/sync/follow/keys.js";
import { encodeSavePayload } from "#lib/sync/follow/payload.js";
import type { ReadResult, RelayClient, RetireResult } from "#lib/sync/follow/relay-client.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { readStored } from "#lib/test-utils/read-stored.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import { buildSavBytes } from "#lib/test-utils/sav.js";
import { holdTurnstileScripts } from "#lib/test-utils/turnstile-script.js";

const PROGRESS_KEY = "mistria-fyi:progress";
const OLD_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const OTHER_KEY = "BBECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const TOKEN = "__________________________________________8";

const blob = (local: Record<string, unknown>): string =>
  JSON.stringify({
    lastImport: null,
    local,
    progress: {
      almanac: [],
      animalCosmetics: {},
      animals: {},
      cosmetics: [],
      mineFloor: 0,
      museum: [],
      renown: 3,
      spells: [],
    },
    version: 1,
    worldState: { season: "spring", weather: "calm" },
  });

const relay = (overrides: Partial<RelayClient>): RelayClient => ({
  create: vi.fn<RelayClient["create"]>().mockResolvedValue({ kind: "created" }),
  read: vi.fn<RelayClient["read"]>().mockResolvedValue({ kind: "empty" }),
  retire: vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "retired" }),
  upload: vi.fn<RelayClient["upload"]>().mockResolvedValue({ kind: "stored" }),
  ...overrides,
});

const load = async (local: Record<string, unknown>, client: RelayClient) => {
  vi.stubGlobal("localStorage", memoryStorage({ [PROGRESS_KEY]: blob(local) }));
  vi.stubGlobal("navigator", {});
  vi.resetModules();
  const { PERSIST_DEBOUNCE_MS, userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
  // Finish the fixture's migration write before a test captures its storage baseline.
  await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS);
  const sharing = {
    ...(await import("#lib/sync/sharing.js")),
    ...(await import("#lib/sync/sharing/relay.js")),
    ...(await import("#lib/sync/sharing/retires.js")),
    ...(await import("#lib/sync/sharing/turnstile.js")),
  };
  sharing.setRelayClient(client);
  sharing.setTurnstileTokenSource(() => Promise.resolve("challenge"));
  return { sharing, userState };
};

type TestSharing = Awaited<ReturnType<typeof load>>["sharing"];
type RetireMock = Mock<RelayClient["retire"]>;

const advanceAndExpectRetireCalls = async (retire: RetireMock, ms: number, count: number) => {
  await vi.advanceTimersByTimeAsync(ms);

  expect(retire).toHaveBeenCalledTimes(count);
};

const COMPUTER = { code: { key: OLD_KEY, token: TOKEN }, kind: "computer" };

const setUp = () => {
  vi.useFakeTimers();
};

const tearDown = () => {
  vi.useRealTimers();
};

/** The Turnstile global, whose widget answers with `token`, or never answers without one. */
const widget = (token?: string) => ({
  remove: vi.fn<() => void>(),
  render: (_container: HTMLElement, options: { callback: (token: string) => void }) => {
    if (token !== undefined) {
      options.callback(token);
    }
    return "1";
  },
});

const openWithHeldTurnstile = async () => {
  const held = holdTurnstileScripts();
  vi.stubGlobal("turnstile", undefined);
  const { sharing } = await load({ syncLane: { kind: "computer" } }, relay({}));
  sharing.setTurnstileTokenSource(sharing.syncTurnstileToken);
  return { held, sharing };
};

const failFirstTurnstileDownload = async (
  held: ReturnType<typeof holdTurnstileScripts>,
  sharing: TestSharing,
) => {
  const failed = sharing.shareCode();
  await vi.waitFor(() => {
    expect(held.scripts()).toHaveLength(1);
  });
  held.fail();

  await expect(failed).resolves.toStrictEqual({ kind: "unreachable" });
  expect(held.scripts()).toStrictEqual([]);
};

describe("the sync widget", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("downloads Turnstile again after a failed attempt, without a reload", async () => {
    const { held, sharing } = await openWithHeldTurnstile();
    await failFirstTurnstileDownload(held, sharing);

    const shared = sharing.shareCode();
    await vi.waitFor(() => {
      expect(held.scripts()).toHaveLength(1);
    });
    held.load(widget("challenge"));
    const result = await shared;

    expect(result.kind).toBe("shared");
  });

  it("gives up on a widget that never calls back", async () => {
    vi.stubGlobal("turnstile", widget());
    const { sharing } = await load({ syncLane: { kind: "computer" } }, relay({}));
    const attempt = Promise.allSettled([sharing.syncTurnstileToken()]);
    await vi.advanceTimersByTimeAsync(30_000);
    const [result] = await attempt;

    expect(result.status).toBe("rejected");
    expect(document.querySelector("body > div[hidden]")).toBeNull();
  });
});

const computerKey = (lane: Awaited<ReturnType<typeof load>>["userState"]["syncLane"]) =>
  lane?.kind === "computer" ? lane.code?.key : undefined;

describe("sharing codes", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("stores the first code only once its mailbox exists", async () => {
    const create = vi.fn<RelayClient["create"]>().mockResolvedValue({ kind: "unreachable" });
    const { sharing, userState } = await load(
      { syncLane: { kind: "computer" } },
      relay({ create }),
    );
    const failed = await sharing.shareCode();

    expect(failed.kind).toBe("unreachable");
    expect(userState.syncLane).toStrictEqual({ kind: "computer" });

    create.mockResolvedValue({ kind: "created" });
    const shared = await sharing.shareCode();

    expect(shared.kind).toBe("shared");
    expect(userState.syncLane).toStrictEqual({
      code: requireKind(shared, "shared").code,
      kind: "computer",
    });
  });

  it("keeps the old code working when a new one is made during the kill switch", async () => {
    const create = vi.fn<RelayClient["create"]>().mockResolvedValue({ kind: "paused", until: 9 });
    const retire = vi.fn<RelayClient["retire"]>();
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ create, retire }));
    const result = await sharing.makeNewCode();

    expect(result).toStrictEqual({ kind: "paused", until: 9 });
    expect(sharing.shareFailureCopy({ kind: "paused" })).toBe("paused");
    expect(userState.syncLane).toStrictEqual(COMPUTER);
    expect(userState.syncPendingRetires).toStrictEqual([]);
    expect(retire).not.toHaveBeenCalled();
  });

  it("retires the old code after the new one is stored", async () => {
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({}));
    const result = await sharing.makeNewCode();

    expect(result.kind).toBe("shared");

    const lane = userState.syncLane;

    expect(computerKey(lane)).not.toBe(OLD_KEY);
    expect(userState.syncPendingRetires).toStrictEqual([]);
  });
});

const rejectProgressWrites = () => {
  const failing = localStorage;
  const setItem = failing.setItem.bind(failing);
  failing.setItem = (name, value) => {
    if (name === PROGRESS_KEY) {
      throw new Error("quota");
    }
    setItem(name, value);
  };
};

describe("writes that don't land", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("keeps the old code & abandons the new mailbox when the new code can't be stored", async () => {
    const retire = vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "retired" });
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
    rejectProgressWrites();

    await expect(sharing.makeNewCode()).resolves.toStrictEqual({ kind: "unreachable" });
    // Only the never-stored new mailbox is retired; the old code was never queued.
    expect(retire).toHaveBeenCalledTimes(1);

    const [[retiredId]] = retire.mock.calls;
    const oldId = await mailboxIdFor(OLD_KEY as FollowKey);

    expect(retiredId).not.toBe(oldId);
    expect(userState.syncLane).toStrictEqual(COMPUTER);
  });
});

const queueRetirementAfterReplacement = async () => {
  vi.useFakeTimers();
  const retire = vi.fn<RelayClient["retire"]>().mockResolvedValueOnce({ kind: "unreachable" });
  retire.mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  await sharing.makeNewCode();
  return { retire, userState };
};

const beginRetireBackoff = async () => {
  vi.useFakeTimers();
  const retire = vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "unreachable" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  const stop = sharing.keepRetiring();
  await sharing.stopSyncing();
  const calls = retire.mock.calls.length;
  return { calls, retire, stop, userState };
};

const reconnectWithRetireAvailable = async (retire: RetireMock) => {
  retire.mockResolvedValue({ kind: "retired" });
  globalThis.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(0);
};

const startThrowingRetire = async () => {
  vi.useFakeTimers();
  const retire = vi
    .fn<RelayClient["retire"]>()
    .mockResolvedValueOnce({ kind: "unreachable" })
    .mockRejectedValueOnce(new Error("boom"))
    .mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  await sharing.stopSyncing();
  await vi.advanceTimersByTimeAsync(5000);
  return { retire, userState };
};

const failRetireConfirmation = async () => {
  const { progressSyncing } = await import("#lib/progress/index.js");
  const confirm = vi.spyOn(progressSyncing, "confirmRetired").mockResolvedValueOnce(false);
  return confirm;
};

describe("retire retries & backoff", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("keeps a retire the relay hasn't confirmed & retries it later", async () => {
    const retire = vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "unreachable" });
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
    await sharing.stopSyncing();

    expect(userState.syncLane).toBeUndefined();
    expect(userState.state.progress.renown).toBe(3);
    expect(userState.syncPendingRetires).toHaveLength(1);

    retire.mockResolvedValue({ kind: "retired" });
    await sharing.retryPendingRetires();

    expect(userState.syncPendingRetires).toStrictEqual([]);
  });

  it("retries a failed retire on a timer, without a reload", async () => {
    const { retire, userState } = await queueRetirementAfterReplacement();

    expect(retire).toHaveBeenCalledTimes(1);
    expect(userState.syncPendingRetires).toHaveLength(1);

    await advanceAndExpectRetireCalls(retire, 4999, 1);

    await advanceAndExpectRetireCalls(retire, 1, 2);

    expect(userState.syncPendingRetires).toStrictEqual([]);

    // Nothing pending, so nothing more is scheduled.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("backs off between failed retires & tries again on coming back online", async () => {
    const { calls, retire, stop, userState } = await beginRetireBackoff();

    await advanceAndExpectRetireCalls(retire, 5000, calls + 1);

    // The next gap doubles.
    await advanceAndExpectRetireCalls(retire, 9999, calls + 1);

    await advanceAndExpectRetireCalls(retire, 1, calls + 2);
    await reconnectWithRetireAvailable(retire);

    expect(retire).toHaveBeenCalledTimes(calls + 3);
    expect(userState.syncPendingRetires).toStrictEqual([]);

    stop();
  });

  it("keeps retrying after a retire throws or its confirmation can't be stored", async () => {
    const { retire, userState } = await startThrowingRetire();

    expect(retire).toHaveBeenCalledTimes(2);

    const confirm = await failRetireConfirmation();
    await advanceAndExpectRetireCalls(retire, 10_000, 3);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(userState.syncPendingRetires).toHaveLength(1);

    await advanceAndExpectRetireCalls(retire, 20_000, 4);

    expect(userState.syncPendingRetires).toStrictEqual([]);
  });

  it("waits as long as the relay asks before retrying a rate-limited retire", async () => {
    vi.useFakeTimers();
    const retire = vi
      .fn<RelayClient["retire"]>()
      .mockResolvedValueOnce({ kind: "rate-limited", retryAfterSeconds: 60 })
      .mockResolvedValue({ kind: "retired" });
    const { sharing } = await load({ syncLane: COMPUTER }, relay({ retire }));
    await sharing.stopSyncing();
    await advanceAndExpectRetireCalls(retire, 59_999, 1);

    await vi.advanceTimersByTimeAsync(1);

    expect(retire).toHaveBeenCalledTimes(2);
  });

  it("stops retrying a retire the relay refused", async () => {
    vi.useFakeTimers();
    const retire = vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "refused" });
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
    await sharing.stopSyncing();

    expect(userState.syncPendingRetires).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

const leaveFirstRetirePending = async () => {
  const retire = vi.fn<RelayClient["retire"]>();
  retire.mockReturnValueOnce(Promise.withResolvers<RetireResult>().promise);
  retire.mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  void sharing.makeNewCode();
  await vi.waitFor(() => {
    expect(retire).toHaveBeenCalledTimes(1);
  });
  const [stuck] = userState.syncPendingRetires;
  return { retire, sharing, stuck, userState };
};

const startStalledAndRateLimitedRetires = async () => {
  vi.useFakeTimers();
  const stalled = Promise.withResolvers<RetireResult>();
  const retire = vi
    .fn<RelayClient["retire"]>()
    .mockReturnValueOnce(stalled.promise)
    .mockResolvedValueOnce({ kind: "rate-limited", retryAfterSeconds: 60 })
    .mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  void sharing.makeNewCode();
  await vi.waitFor(() => {
    expect(retire).toHaveBeenCalledTimes(1);
  });
  await sharing.makeNewCode();

  expect(retire).toHaveBeenCalledTimes(2);

  return { retire, stalled, userState };
};

const startStalledAndFailedRetires = async () => {
  vi.useFakeTimers();
  const retire = vi
    .fn<RelayClient["retire"]>()
    .mockReturnValueOnce(Promise.withResolvers<RetireResult>().promise)
    .mockResolvedValueOnce({ kind: "unreachable" })
    .mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  void sharing.makeNewCode();
  await vi.waitFor(() => {
    expect(retire).toHaveBeenCalledTimes(1);
  });
  await sharing.makeNewCode();
  return { retire, userState };
};

const stopWithRefusedRetire = async () => {
  vi.useFakeTimers();
  const retire = vi.fn<RelayClient["retire"]>().mockResolvedValueOnce({ kind: "refused" });
  retire.mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  const stop = sharing.keepRetiring();
  await sharing.stopSyncing();
  return { retire, stop, userState };
};

describe("retiring several codes", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("retires & confirms each code on its own while another request never settles", async () => {
    const { retire, sharing, stuck, userState } = await leaveFirstRetirePending();

    await sharing.makeNewCode();

    expect(retire).toHaveBeenCalledTimes(2);
    expect(userState.syncPendingRetires).toStrictEqual([stuck]);

    // An attempt leaves the stalled mailbox alone rather than stacking a second request on it.
    await sharing.retryPendingRetires();

    expect(retire).toHaveBeenCalledTimes(2);
  });

  it("hands over the new code after a moment, even while the old one's retire stalls", async () => {
    vi.useFakeTimers();
    const retire = vi.fn<RelayClient["retire"]>();
    retire.mockReturnValue(Promise.withResolvers<RetireResult>().promise);
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
    const made = sharing.makeNewCode();
    await vi.waitFor(() => {
      expect(retire).toHaveBeenCalledTimes(1);
    });
    await vi.advanceTimersByTimeAsync(3000);

    await expect(made).resolves.toMatchObject({ kind: "shared" });
    expect(userState.syncPendingRetires).toHaveLength(1);
  });

  it("retries one code on time while another stalls, & keeps each code's own wait", async () => {
    const { retire, stalled, userState } = await startStalledAndRateLimitedRetires();

    // The stalled request ending mustn't move the wait the relay asked for on the other code.
    stalled.resolve({ kind: "unreachable" });
    await advanceAndExpectRetireCalls(retire, 4999, 2);

    await advanceAndExpectRetireCalls(retire, 1, 3);

    expect(userState.syncPendingRetires).toHaveLength(1);

    await advanceAndExpectRetireCalls(retire, 55_000, 4);

    expect(userState.syncPendingRetires).toStrictEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a failed code on time while another request stays stalled", async () => {
    const { retire, userState } = await startStalledAndFailedRetires();

    expect(userState.syncPendingRetires).toHaveLength(2);

    await advanceAndExpectRetireCalls(retire, 5000, 3);

    expect(userState.syncPendingRetires).toHaveLength(1);
  });

  it("tries a refused retire again when the player comes back, & no sooner", async () => {
    const { retire, stop, userState } = await stopWithRefusedRetire();
    await advanceAndExpectRetireCalls(retire, 600_000, 1);

    document.dispatchEvent(new Event("visibilitychange"));
    await advanceAndExpectRetireCalls(retire, 0, 2);

    expect(userState.syncPendingRetires).toStrictEqual([]);

    stop();
  });
});

const waitForPendingRetire = async () => {
  const answer = Promise.withResolvers<RetireResult>();
  const retire = vi.fn<RelayClient["retire"]>().mockReturnValueOnce(answer.promise);
  retire.mockResolvedValue({ kind: "retired" });
  const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
  void sharing.stopSyncing();
  await vi.waitFor(() => {
    expect(retire).toHaveBeenCalledTimes(1);
  });
  return { answer, retire, sharing, userState };
};

const stopWithRateLimitedRetire = async () => {
  vi.useFakeTimers();
  const retire = vi.fn<RelayClient["retire"]>();
  retire.mockResolvedValue({ kind: "rate-limited", retryAfterSeconds: 60 });
  const { sharing } = await load({ syncLane: COMPUTER }, relay({ retire }));
  const stop = sharing.keepRetiring();
  await sharing.stopSyncing();
  const calls = retire.mock.calls.length;
  return { calls, retire, stop };
};

const retireFirstCode = async (sharing: TestSharing) => {
  const status = await import("#lib/sync/retire-status.svelte.js");
  await sharing.makeNewCode();
  return status;
};

const keepRefusingOneMailbox = (retire: RetireMock, refused: { mailboxId: string }) => {
  retire.mockImplementation((mailboxId) =>
    Promise.resolve({ kind: mailboxId === refused.mailboxId ? "refused" : "unreachable" }),
  );
};

const leaveSecondRetirePending = async () => {
  vi.useFakeTimers();
  const answer = Promise.withResolvers<{ kind: "unreachable" }>();
  const retire = vi.fn<RelayClient["retire"]>().mockResolvedValueOnce({ kind: "unreachable" });
  retire.mockReturnValueOnce(answer.promise);
  const { sharing } = await load({ syncLane: COMPUTER }, relay({ retire }));
  await sharing.stopSyncing();
  const stop = sharing.keepRetiring();
  await vi.advanceTimersByTimeAsync(0);
  return { answer, retire, stop };
};

describe("retire refusal & retry timing", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("tries again when a retry comes in just as the relay refuses", async () => {
    const { answer, sharing, retire, userState } = await waitForPendingRetire();
    answer.resolve({ kind: "refused" });
    await answer.promise;
    await sharing.retryPendingRetires();

    expect(retire).toHaveBeenCalledTimes(2);
    expect(userState.syncPendingRetires).toStrictEqual([]);
  });

  it("leaves a wait the relay asked for alone when the player comes back", async () => {
    const { calls, retire, stop } = await stopWithRateLimitedRetire();

    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);

    expect(retire).toHaveBeenCalledTimes(calls);

    stop();
  });

  it("is stuck only once every pending code was refused", async () => {
    vi.useFakeTimers();
    const retire = vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "refused" });
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
    const { retireStatus } = await retireFirstCode(sharing);

    expect(retireStatus.stuck(userState.syncPendingRetires)).toBe(true);

    const [refused] = userState.syncPendingRetires;
    keepRefusingOneMailbox(retire, refused);
    await sharing.makeNewCode();

    expect(userState.syncPendingRetires).toHaveLength(2);
    expect(retireStatus.stuck(userState.syncPendingRetires)).toBe(false);
  });

  it("goes back to trying when a refused code gets another answer", async () => {
    vi.useFakeTimers();
    const retire = vi.fn<RelayClient["retire"]>().mockResolvedValueOnce({ kind: "refused" });
    retire.mockResolvedValue({ kind: "unreachable" });
    const { sharing, userState } = await load({ syncLane: COMPUTER }, relay({ retire }));
    const { retireStatus } = await import("#lib/sync/retire-status.svelte.js");
    await sharing.stopSyncing();

    expect(retireStatus.stuck(userState.syncPendingRetires)).toBe(true);

    await sharing.retryPendingRetires();

    expect(retireStatus.stuck(userState.syncPendingRetires)).toBe(false);
  });

  it("schedules nothing once stopped, even from an attempt already under way", async () => {
    const { answer, retire, stop } = await leaveSecondRetirePending();

    expect(retire).toHaveBeenCalledTimes(2);

    stop();
    answer.resolve({ kind: "unreachable" });
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.getTimerCount()).toBe(0);
  });
});

const listenForQueuedRetires = async () => {
  vi.useFakeTimers();
  const retire = vi.fn<RelayClient["retire"]>().mockResolvedValue({ kind: "unreachable" });
  const { sharing } = await load({ syncLane: COMPUTER }, relay({ retire }));
  const stop = sharing.keepRetiring();
  await vi.advanceTimersByTimeAsync(0);
  return { retire, stop };
};

const queueRetireFromAnotherTab = async () => {
  // The other tab stopped syncing & queued the old code's retire.
  const stored = readStored(localStorage, PROGRESS_KEY) as {
    local: Record<string, unknown>;
  };
  const { syncLane: _lane, ...local } = stored.local;
  const queued = {
    ...stored,
    local: {
      ...local,
      syncPendingRetires: [{ mailboxId: await mailboxIdFor(OLD_KEY as FollowKey), token: TOKEN }],
    },
  };
  const newValue = JSON.stringify(queued);
  localStorage.setItem(PROGRESS_KEY, newValue);
  globalThis.dispatchEvent(new StorageEvent("storage", { key: PROGRESS_KEY, newValue }));
  await vi.advanceTimersByTimeAsync(0);
  return newValue;
};

describe("retiring from another tab", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("tries a retire another tab queued, in case that tab closes first", async () => {
    const { retire, stop } = await listenForQueuedRetires();

    expect(retire).not.toHaveBeenCalled();

    const newValue = await queueRetireFromAnotherTab();

    expect(retire).toHaveBeenCalledTimes(1);

    // Its own backoff keeps going from here, & the same retire doesn't wake it again.
    globalThis.dispatchEvent(new StorageEvent("storage", { key: PROGRESS_KEY, newValue }));
    await advanceAndExpectRetireCalls(retire, 0, 1);

    await advanceAndExpectRetireCalls(retire, 5000, 2);

    stop();
  });

  it("retires nothing when a following device stops", async () => {
    const retire = vi.fn<RelayClient["retire"]>();
    const { sharing, userState } = await load(
      { syncLane: { key: OLD_KEY, kind: "following" } },
      relay({ retire }),
    );
    await sharing.stopSyncing();

    expect(userState.syncLane).toBeUndefined();
    expect(retire).not.toHaveBeenCalled();
  });
});

const envelopeRead = async (key: FollowKey, save: Uint8Array<ArrayBuffer>): Promise<ReadResult> => {
  const keys = await deriveFollowKeys(key);
  const plaintext = encodeSavePayload({
    header: { fileName: "game-1315159680-autosave.sav", modified: 1_700_000_000_000 },
    save,
  });
  const envelope = await sealEnvelope(keys, { counter: 2, version: 1 }, plaintext);
  return { counter: 2, envelope, kind: "envelope", version: 1 };
};

const loadFollowerWithEmptyThenReadableMailbox = async (key: FollowKey) => {
  const currentLane = { key: OTHER_KEY, kind: "following" } as const;
  const save = buildSavBytes({ player: { name: "Robin" } });
  const read = vi
    .fn<RelayClient["read"]>()
    .mockResolvedValueOnce({ kind: "empty" })
    .mockResolvedValue(await envelopeRead(key, save));
  const { sharing, userState } = await load({ syncLane: currentLane }, relay({ read }));
  const before = localStorage.getItem(PROGRESS_KEY);
  return { before, currentLane, sharing, userState };
};

const expectEmptyMailboxLeavesProgress = async (
  key: FollowKey,
  snapshot: Awaited<ReturnType<typeof loadFollowerWithEmptyThenReadableMailbox>>,
) => {
  const { before, currentLane, sharing, userState } = snapshot;

  await expect(sharing.switchCode(key)).resolves.toStrictEqual({ kind: "empty" });
  expect(userState.syncLane).toStrictEqual(currentLane);
  expect(userState.state.progress.renown).toBe(3);
  expect(localStorage.getItem(PROGRESS_KEY)).toBe(before);
};

const deferFollowingSave = async (key: FollowKey) => {
  const save = buildSavBytes({ player: { name: "Robin" } });
  const response = await envelopeRead(key, save);
  const pendingRead = Promise.withResolvers<ReadResult>();
  const read = vi.fn<RelayClient["read"]>().mockReturnValue(pendingRead.promise);
  const { sharing, userState } = await load({}, relay({ read }));
  const { PERSIST_DEBOUNCE_MS } = await import("#lib/stores/user-state.svelte.js");
  const before = localStorage.getItem(PROGRESS_KEY);
  return {
    before,
    debounceMs: PERSIST_DEBOUNCE_MS,
    pendingRead,
    read,
    response,
    sharing,
    userState,
  };
};

describe("following a code", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  const key = OLD_KEY as FollowKey;

  it("changes nothing when the first fetch fails", async () => {
    const read = vi.fn<RelayClient["read"]>().mockResolvedValue({ kind: "unreachable" });
    const { sharing, userState } = await load({}, relay({ read }));
    const before = localStorage.getItem(PROGRESS_KEY);

    await expect(sharing.followCode(key)).resolves.toStrictEqual({ kind: "unreachable" });
    expect(localStorage.getItem(PROGRESS_KEY)).toBe(before);
    expect(userState.syncLane).toBeUndefined();
    expect(userState.state.progress.renown).toBe(3);
  });

  it("changes nothing while the mailbox is empty or retired", async () => {
    const read = vi
      .fn<RelayClient["read"]>()
      .mockResolvedValueOnce({ kind: "empty" })
      .mockResolvedValueOnce({ kind: "retired" });
    const { sharing, userState } = await load({}, relay({ read }));

    await expect(sharing.followCode(key)).resolves.toStrictEqual({ kind: "empty" });
    await expect(sharing.followCode(key)).resolves.toStrictEqual({ kind: "retired" });
    expect(userState.syncLane).toBeUndefined();
    expect(userState.state.progress.renown).toBe(3);
  });

  it("switches codes only after an empty mailbox has a readable save", async () => {
    const snapshot = await loadFollowerWithEmptyThenReadableMailbox(key);
    const { sharing, userState } = snapshot;
    await expectEmptyMailboxLeavesProgress(key, snapshot);

    const switched = await sharing.switchCode(key);

    expect(switched.kind).toBe("applied");
    expect(userState.syncLane).toStrictEqual({ key, kind: "following" });
    expect(userState.state.progress.renown).toBe(3);
  });

  it("starts the lane in the write that applies the first save", async () => {
    const save = buildSavBytes({
      header: { farm_name: "Sunny Meadow", name: "Robin" },
      player: { name: "Robin" },
    });
    const read = vi.fn<RelayClient["read"]>().mockResolvedValue(await envelopeRead(key, save));
    const { sharing, userState } = await load({}, relay({ read }));
    const outcome = await sharing.followCode(key);

    expect(outcome.kind).toBe("applied");
    expect(userState.syncLane).toStrictEqual({ key, kind: "following" });
    expect(userState.state.progress.renown).toBe(0);
    expect(userState.state.lastImport?.playerName).toBe("Robin");

    const stored = readStored(localStorage, PROGRESS_KEY) as {
      local: unknown;
    };

    // The receipt lands in that same write, so the receiver doesn't apply this envelope again.
    expect(stored.local).toStrictEqual({
      syncFreshness: { gaps: [], modified: 1_700_000_000_000 },
      syncLane: { key, kind: "following" },
      syncReceipt: {
        counter: 2,
        hash: expect.stringMatching(/^[\w-]{43}$/u) as string,
        mailboxId: await mailboxIdFor(key),
      },
      trackingLane: "sync",
    });
  });

  it("changes nothing when the player left before the save arrived", async () => {
    const { before, debounceMs, pendingRead, read, response, sharing, userState } =
      await deferFollowingSave(key);
    let stillWanted = true;
    const following = sharing.followCode(key, () => stillWanted);
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledTimes(1);
    });
    stillWanted = false;
    // A slow relay must not let hydration's auto-save look like a cancelled follow's write.
    await vi.advanceTimersByTimeAsync(debounceMs);
    pendingRead.resolve(response);

    await expect(following).resolves.toStrictEqual({ kind: "unreachable" });
    expect(localStorage.getItem(PROGRESS_KEY)).toBe(before);
    expect({
      lane: userState.syncLane,
      renown: userState.state.progress.renown,
    }).toStrictEqual({ lane: undefined, renown: 3 });
  });

  it("changes nothing when the save inside can't be read", async () => {
    const read = vi
      .fn<RelayClient["read"]>()
      .mockResolvedValue(await envelopeRead(key, new Uint8Array([1, 2, 3])));
    const { sharing, userState } = await load({}, relay({ read }));

    await expect(sharing.followCode(key)).resolves.toStrictEqual({ kind: "unreadable" });
    expect(userState.syncLane).toBeUndefined();
  });
});
