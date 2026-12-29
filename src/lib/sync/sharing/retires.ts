import { progressSyncing } from "#lib/progress/index.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { createDeferred } from "#lib/utils/deferred.js";
import { MS_PER_SECOND } from "#lib/utils/units.js";

import type { PendingRetire } from "../follow.js";
import type { MailboxId } from "../follow/keys.js";
import type { RetireResult } from "../follow/relay-client.js";
import { retireStatus } from "../retire-status.svelte.js";
import { relayClient } from "./relay.js";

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
    result = await relayClient().retire(pending.mailboxId, pending.token);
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
 * Gives a retire a moment to land, so a quick relay shows no warning. A slow one mustn't hold back
 * the new code, or hide that the old one still works.
 */
const settleRetires = async (): Promise<void> => {
  const late = createDeferred<void>();
  const timer = setTimeout(late.resolve, RETIRE_SETTLE_MS);
  await Promise.race([retryPendingRetires(), late.promise]);
  clearTimeout(timer);
};

export { keepRetiring, resumeStoppedRetires, retryPendingRetires, settleRetires };
