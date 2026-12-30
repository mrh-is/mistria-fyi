/**
 * The side effects of sharing a code & leaving a lane: the relay requests, & the writes that
 * record their results. Each write lands before the request that depends on it, so a code appears
 * only once its mailbox exists, & a code is retired only once the write that stopped it landed.
 */

import { progressSyncing } from "#lib/progress/index.js";

import type { OpenResult, ShareResult, SharedCode } from "./follow.js";
import { openFollowKey, pendingRetireFor, shareNewCode } from "./follow.js";
import type { FollowKey } from "./follow/codes.js";
import type { RelayFailure, RelayRefusal } from "./follow/relay-client.js";
import type { ReadSave } from "./read-save.js";
import { readSavePayload, stampOf } from "./read-save.js";
import { relayClient } from "./sharing/relay.js";
import { retryPendingRetires, settleRetires } from "./sharing/retires.js";
import { requestTurnstileToken } from "./sharing/turnstile.js";

/**
 * Retires a mailbox this device created but couldn't store the code for, so no code nobody holds
 * stays live. Best effort: nobody has seen the code, so a failure leaves nothing reachable.
 */
const abandon = async (code: SharedCode): Promise<void> => {
  const { mailboxId, token } = await pendingRetireFor(code);
  await relayClient().retire(mailboxId, token);
};

/** The first code the computer lane shares; stored only once its mailbox exists. */
const shareCode = async (): Promise<ShareResult> => {
  const result = await shareNewCode(relayClient(), requestTurnstileToken);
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
  const result = await shareNewCode(relayClient(), requestTurnstileToken);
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
  | { readonly kind: "applied"; readonly save: ReadSave }
  | { readonly kind: "unreadable" }
  | Exclude<OpenResult, { kind: "save" }>;

type OpenedSave = Extract<OpenResult, { kind: "save" }>;

/** Opens a code & reads its latest save, changing nothing on this device. */
const readFollowedSave = async (
  key: FollowKey,
): Promise<
  { kind: "read"; opened: OpenedSave; save: ReadSave } | Exclude<FollowOutcome, { kind: "applied" }>
> => {
  const opened = await openFollowKey(relayClient(), key);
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

export { followCode, makeNewCode, shareCode, shareFailureCopy, stopSyncing, switchCode };
export type { FollowOutcome, ShareFailureCopy };
