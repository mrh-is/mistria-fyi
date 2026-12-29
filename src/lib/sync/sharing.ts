/**
 * The side effects of sharing a code & leaving a lane: the relay requests, & the writes that
 * record their results. Each write lands before the request that depends on it, so a code appears
 * only once its mailbox exists, & a code is retired only once the write that stopped it landed.
 */
import { progressSyncing } from "#lib/progress/index.js";
import { ensureTurnstileScript } from "#lib/turnstile.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { createDeferred } from "#lib/utils/deferred.js";
import { MS_PER_SECOND } from "#lib/utils/units.js";

import { createRelayClient, openFollowKey, pendingRetireFor, shareNewCode } from "./follow.js";
import type {
  FollowKey,
  MailboxId,
  OpenResult,
  PendingRetire,
  RelayClient,
  RelayFailure,
  RelayRefusal,
  RetireResult,
  ShareResult,
  SharedCode,
} from "./follow.js";
import { readSavePayload, stampOf } from "./read-save.js";
import type { ReadSave } from "./read-save.js";
import { retireStatus } from "./retire-status.svelte.js";

/**
 * The dedicated invisible Turnstile widget for mailbox creation, with the relay's `sync-create`
 * action (`relay/README.md` § Maintainer launch). It's separate from the feedback widget, and its
 * site key is public.
 */
const SYNC_TURNSTILE_SITE_KEY = "0x4AAAAAAFtIVmbS8YY4O4dt";
const SYNC_TURNSTILE_ACTION = "sync-create";
/** How long the invisible widget may take, so a widget that never calls back can't hang a share. */
const SYNC_TURNSTILE_TIMEOUT_MS = 30_000;

let relay: RelayClient = createRelayClient();

/** Swaps the relay client, for tests. */
const setRelayClient = (client: RelayClient): void => {
  relay = client;
};

/** The relay client sharing & following use, which the receiver reads through too. */
const relayClient = (): RelayClient => relay;

/** Renders the invisible widget in `container`, waits for its token, & removes it. */
const solveWidget = async (
  turnstile: NonNullable<typeof globalThis.turnstile>,
  container: HTMLElement,
): Promise<string> => {
  const { promise, reject, resolve } = createDeferred<string>();
  const deadline = setTimeout(() => {
    reject(new Error("Turnstile timed out"));
  }, SYNC_TURNSTILE_TIMEOUT_MS);
  let widgetId: string | undefined;
  try {
    widgetId = turnstile.render(container, {
      action: SYNC_TURNSTILE_ACTION,
      callback: resolve,
      "error-callback": (code) => {
        reject(new Error(`Turnstile failed: ${code}`));
      },
      "expired-callback": () => {
        reject(new Error("Turnstile expired"));
      },
      sitekey: SYNC_TURNSTILE_SITE_KEY,
    });
    return await promise;
  } finally {
    clearTimeout(deadline);
    if (widgetId !== undefined) {
      turnstile.remove(widgetId);
    }
  }
};

/** Runs the invisible widget once & resolves with its token. */
const syncTurnstileToken = async (): Promise<string> => {
  await ensureTurnstileScript();
  const { turnstile } = globalThis;
  if (!turnstile) {
    throw new Error("Turnstile unavailable");
  }
  const container = document.createElement("div");
  container.hidden = true;
  document.body.append(container);
  try {
    return await solveWidget(turnstile, container);
  } finally {
    container.remove();
  }
};

let turnstileToken: () => Promise<string> = syncTurnstileToken;

/** Swaps the Turnstile token source, for tests. */
const setTurnstileTokenSource = (source: () => Promise<string>): void => {
  turnstileToken = source;
};

const FIRST_RETIRE_RETRY_MS = 5000;
const MAX_RETIRE_RETRY_MS = 300_000;
/** How long “Make a new code” waits on the old code's retire before moving on without it. */
const RETIRE_SETTLE_MS = 3000;

/** Each mailbox retries on its own clock, so nothing about one can delay or shorten another's. */
const retireTimers = new Map<MailboxId, ReturnType<typeof setTimeout>>();
const retireDelays = new Map<MailboxId, number>();
/** The mailboxes with a retire under way, so a stalled request holds up only its own mailbox. */
const retiring = new Set<MailboxId>();
/** Bumped by {@link keepRetiring}'s stop, so an attempt still under way schedules nothing after. */
let retireGeneration = 0;
/** The pending mailboxes this tab last knew of, so another tab's new retire wakes the retries. */
let knownPending = "";

const pendingIds = (): string =>
  progressSyncing.syncPendingRetires
    .map(({ mailboxId }) => mailboxId)
    .toSorted()
    .join(",");

const isPending = (mailboxId: MailboxId): boolean =>
  progressSyncing.syncPendingRetires.some((pending) => pending.mailboxId === mailboxId);

/** How long to wait before trying again, or `undefined` when only the player coming back can help. */
const retireWait = (result: RetireResult, delay: number): number | undefined => {
  if (result.kind === "refused") {
    return undefined;
  }
  let wait = delay;
  if (result.kind === "rate-limited" && result.retryAfterSeconds !== undefined) {
    wait = Math.max(wait, result.retryAfterSeconds * MS_PER_SECOND);
  } else if (result.kind === "paused" && result.until !== undefined) {
    wait = Math.max(wait, result.until - Date.now());
  }
  return Math.min(wait, MAX_RETIRE_RETRY_MS);
};

const clearRetireTimer = (mailboxId: MailboxId): void => {
  clearTimeout(retireTimers.get(mailboxId));
  retireTimers.delete(mailboxId);
};

const startRetireTimer = (pending: DeepReadonly<PendingRetire>, wait: number): void => {
  const { mailboxId } = pending;
  clearRetireTimer(mailboxId);
  retireTimers.set(
    mailboxId,
    setTimeout(() => {
      retireTimers.delete(mailboxId);
      if (isPending(mailboxId)) {
        void retireOne(pending);
      }
    }, wait),
  );
};

/** A leaked code keeps working until its retire lands, so it retries like an upload does. */
const scheduleRetire = (pending: DeepReadonly<PendingRetire>, result: RetireResult): void => {
  const { mailboxId } = pending;
  if (!isPending(mailboxId)) {
    retireDelays.delete(mailboxId);
    return;
  }
  const delay = retireDelays.get(mailboxId) ?? FIRST_RETIRE_RETRY_MS;
  const wait = retireWait(result, delay);
  if (wait === undefined) {
    return;
  }
  retireDelays.set(mailboxId, Math.min(delay * 2, MAX_RETIRE_RETRY_MS));
  startRetireTimer(pending, wait);
};

/** Records how an attempt that began in `generation` ended, & schedules the next one. */
const settleAttempt = (
  pending: DeepReadonly<PendingRetire>,
  result: RetireResult,
  generation: number,
): void => {
  retiring.delete(pending.mailboxId);
  retireStatus.note(pending.mailboxId, result.kind === "refused");
  knownPending = pendingIds();
  if (generation === retireGeneration) {
    scheduleRetire(pending, result);
  }
};

/** Retires, confirms, & reschedules one code, whatever the others are doing. Never rejects. */
const retireOne = async (pending: DeepReadonly<PendingRetire>): Promise<void> => {
  const generation = retireGeneration;
  retiring.add(pending.mailboxId);
  let result: RetireResult;
  try {
    result = await relay.retire(pending.mailboxId, pending.token);
    if (result.kind === "retired") {
      await progressSyncing.confirmRetired([pending]);
    }
  } catch {
    result = { kind: "unreachable" };
  }
  // In the same step as the answer: a retry that comes in between would skip this mailbox.
  settleAttempt(pending, result, generation);
};

/**
 * Retries every pending retire now, & forgets the ones the relay confirmed. Any still pending
 * retry with backoff for as long as the page stays open. A retire already under way is left to
 * finish, so one that stalls can't hold up any other.
 */
const retryPendingRetires = async (): Promise<void> => {
  retireDelays.clear();
  const idle = progressSyncing.syncPendingRetires.filter(
    ({ mailboxId }) => !retiring.has(mailboxId),
  );
  for (const { mailboxId } of idle) {
    clearRetireTimer(mailboxId);
  }
  await Promise.all(idle.map((pending) => retireOne(pending)));
  knownPending = pendingIds();
};

/**
 * Tries the retires that stopped, which no timer will. Waits a relay asked for keep running, so
 * this is safe to call whenever the player comes back.
 */
const resumeStoppedRetires = async (): Promise<void> => {
  const stopped = progressSyncing.syncPendingRetires.filter(
    ({ mailboxId }) => !retiring.has(mailboxId) && !retireTimers.has(mailboxId),
  );
  await Promise.all(stopped.map((pending) => retireOne(pending)));
};

const resumeWhenVisible = (): void => {
  if (document.visibilityState === "visible") {
    void resumeStoppedRetires();
  }
};

const retryOnline = (): void => {
  void retryPendingRetires();
};

/** Another tab queued a retire: this one tries it too, in case that tab closes first. */
const retryNewlyPending = (): void => {
  const ids = pendingIds();
  if (ids === knownPending) {
    return;
  }
  knownPending = ids;
  if (ids !== "") {
    void retryPendingRetires();
  }
};

/**
 * Retries pending retires now, whenever the browser comes back online, & whenever another tab
 * queues one. Returns what stops it.
 */
const keepRetiring = (): (() => void) => {
  globalThis.addEventListener("online", retryOnline);
  // The store's own listener, added first, has already read the other tab's write.
  globalThis.addEventListener("storage", retryNewlyPending);
  globalThis.addEventListener("pageshow", resumeWhenVisible);
  document.addEventListener("visibilitychange", resumeWhenVisible);
  retryOnline();
  return () => {
    globalThis.removeEventListener("online", retryOnline);
    globalThis.removeEventListener("storage", retryNewlyPending);
    globalThis.removeEventListener("pageshow", resumeWhenVisible);
    document.removeEventListener("visibilitychange", resumeWhenVisible);
    retireGeneration += 1;
    for (const timer of retireTimers.values()) {
      clearTimeout(timer);
    }
    retireTimers.clear();
  };
};

/**
 * Retires a mailbox this device created but couldn't store the code for, so no code nobody holds
 * stays live. Best effort: nobody has seen the code, so a failure leaves nothing reachable.
 */
const abandon = async (code: SharedCode): Promise<void> => {
  const { mailboxId, token } = await pendingRetireFor(code);
  await relay.retire(mailboxId, token);
};

/**
 * Gives a retire a moment to land, so a quick relay shows no warning. A slow one mustn't hold back
 * the new code, or hide that the old one still works.
 */
const settleRetires = async (): Promise<void> => {
  const late = createDeferred<void>();
  const timer = setTimeout(late.resolve, RETIRE_SETTLE_MS);
  await Promise.race([retryPendingRetires(), late.promise]);
  clearTimeout(timer);
};

/** The first code the computer lane shares; stored only once its mailbox exists. */
const shareCode = async (): Promise<ShareResult> => {
  const result = await shareNewCode(relay, turnstileToken);
  if (result.kind !== "shared") {
    return result;
  }
  if (await progressSyncing.setSharedCode(result.code)) {
    return result;
  }
  await abandon(result.code);
  return { kind: "unreachable" };
};

/** The code this device shares, if it's in the computer lane & has one. */
const sharedCodeNow = () => {
  const lane = progressSyncing.syncLane;
  return lane?.kind === "computer" ? lane.code : undefined;
};

/**
 * “Make a new code”: creates & stores the new code first, then retires the old one. If the new
 * one can't be made, the old one keeps working.
 */
const makeNewCode = async (): Promise<ShareResult> => {
  const old = sharedCodeNow();
  const result = await shareNewCode(relay, turnstileToken);
  if (result.kind !== "shared") {
    return result;
  }
  const replaced = old ? { code: old, retire: await pendingRetireFor(old) } : undefined;
  if (!(await progressSyncing.setSharedCode(result.code, replaced))) {
    // The new code never stored (or another tab replaced the old one first), so whichever code is
    // stored keeps working.
    await abandon(result.code);
    return { kind: "unreachable" };
  }
  await settleRetires();
  return result;
};

/**
 * “Stop syncing”: leaves the lane, keeping progress. On the computer, its code is queued to retire
 * in that same write & retired after it.
 */
const stopSyncing = async (): Promise<void> => {
  const code = sharedCodeNow();
  const stopped = code ? { code, retire: await pendingRetireFor(code) } : undefined;
  if (await progressSyncing.stopSyncing(stopped)) {
    await retryPendingRetires();
  }
};

/** The copy a failed share shows. */
type ShareFailureCopy = "paused" | "refused" | "too-many" | "unreachable";

const shareFailureCopy = (failure: RelayFailure | RelayRefusal): ShareFailureCopy => {
  if (failure.kind === "paused") {
    return "paused";
  }
  if (failure.kind === "refused") {
    return "refused";
  }
  if (failure.kind === "rate-limited") {
    return "too-many";
  }
  return "unreachable";
};

/** What following a code did. Anything but `applied` changed nothing on this device. */
type FollowOutcome =
  | { kind: "applied"; save: ReadSave }
  | { kind: "unreadable" }
  | Exclude<OpenResult, { kind: "save" }>;

type OpenedSave = Extract<OpenResult, { kind: "save" }>;

/** Opens a code & reads its latest save, changing nothing on this device. */
const readFollowedSave = async (
  key: FollowKey,
): Promise<
  { kind: "read"; opened: OpenedSave; save: ReadSave } | Exclude<FollowOutcome, { kind: "applied" }>
> => {
  const opened = await openFollowKey(relay, key);
  if (opened.kind !== "save") {
    return opened;
  }
  try {
    return { kind: "read", opened, save: await readSavePayload(opened.payload) };
  } catch {
    return { kind: "unreadable" };
  }
};

/**
 * Follows a code: reads its latest save &, only if one is there & readable, starts the following
 * lane with it in one write that erases progress. Until then the key lives only in the page, so a
 * fetch that fails, an empty mailbox, or a retired code leaves the device exactly as it was. The
 * erase also waits on `stillWanted`, so a player who left the page meanwhile keeps their progress.
 */
const followCode = async (
  key: FollowKey,
  stillWanted: () => boolean = () => true,
): Promise<FollowOutcome> => {
  const read = await readFollowedSave(key);
  if (read.kind !== "read") {
    return read;
  }
  const { opened, save } = read;
  // A player who left setup while the fetch ran never sees their progress erased.
  if (!stillWanted()) {
    return { kind: "unreachable" };
  }
  const stamp = stampOf(save, { counter: opened.counter, mailboxId: opened.mailboxId });
  if (
    !(await progressSyncing.startSyncLane({ key, kind: "following" }, save, { stamp, stillWanted }))
  ) {
    return { kind: "unreachable" };
  }
  return { kind: "applied", save };
};

/**
 * Switches a following device to another code without leaving its lane. The next save applies
 * with the usual rules, so this only checks the code can be read before switching.
 */
const switchCode = async (
  key: FollowKey,
  stillWanted: () => boolean = () => true,
): Promise<FollowOutcome> => {
  const read = await readFollowedSave(key);
  if (read.kind !== "read") {
    return read;
  }
  // Checked again inside the write lock, so leaving while it waits switches nothing.
  if (!stillWanted() || !(await progressSyncing.switchFollowKey(key, stillWanted))) {
    return { kind: "unreachable" };
  }
  return { kind: "applied", save: read.save };
};

export {
  followCode,
  keepRetiring,
  makeNewCode,
  relayClient,
  resumeStoppedRetires,
  retryPendingRetires,
  setRelayClient,
  setTurnstileTokenSource,
  shareCode,
  shareFailureCopy,
  stopSyncing,
  switchCode,
  syncTurnstileToken,
};
export type { FollowOutcome, ShareFailureCopy };
