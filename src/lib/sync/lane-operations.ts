import type { ProgressHistory } from "#lib/engine/provenance.js";
import { applyAdditiveSave } from "#lib/engine/save-progress.js";
import { nextFreshness } from "#lib/engine/sync-freshness.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { copyDeviceLocal } from "./lane-state.js";
import type {
  DeviceLocalState,
  PendingRetire,
  SharedCode,
  SyncApplyStamp,
  SyncLane,
  SyncedSave,
} from "./lane-state.js";

/** The `local` slots an applied save advances, which only an applying write may set. */
const stampedLocal = (
  previous: DeviceLocalState["syncFreshness"],
  { gameDate, modified, receipt }: SyncApplyStamp,
): Pick<DeviceLocalState, "syncFreshness" | "syncReceipt"> => ({
  syncFreshness: nextFreshness(previous, modified, gameDate),
  syncReceipt: { ...receipt },
});

const withRetire = (
  pending: readonly PendingRetire[] | undefined,
  retire: PendingRetire | undefined,
): PendingRetire[] | undefined => {
  if (retire === undefined) {
    return pending === undefined ? undefined : [...pending];
  }
  const others = (pending ?? []).filter((entry) => entry.mailboxId !== retire.mailboxId);
  return [...others, { ...retire }];
};

/** The first save for a lane starts from fresh progress, before anything is published. */
const stageSyncSave = (
  staged: {
    history: Mutable<ProgressHistory>;
    lastImport: null | SaveImportMetadata;
    progress: Mutable<ProgressState>;
  },
  save: SyncedSave,
): void => {
  staged.lastImport = save.metadata;
  applyAdditiveSave(
    { history: staged.history, progress: staged.progress },
    save.completed,
    save.playtime,
  );
};

/**
 * A lane start replaces the old lane and receipt while keeping unrelated local data, and puts the
 * device on the sync tracking lane.
 */
const startLaneLocal = (
  stored: DeviceLocalState,
  lane: SyncLane,
  stamp: SyncApplyStamp | undefined,
): DeviceLocalState => {
  const { syncFreshness: _freshness, syncLane: _lane, syncReceipt: _receipt, ...kept } = stored;
  return {
    ...kept,
    ...(stamp && stampedLocal(undefined, stamp)),
    syncLane: lane,
    trackingLane: "sync",
  };
};

type LocalPatch = (stored: DeepReadonly<DeviceLocalState>) => DeviceLocalState | undefined;
interface RetiredCode {
  code: SharedCode;
  retire: PendingRetire;
}

interface SyncLaneOperations {
  confirmRetired: (confirmed: readonly PendingRetire[]) => Promise<boolean>;
  setSharedCode: (code: SharedCode, replaced?: RetiredCode) => Promise<boolean>;
  stopSyncing: (stopped?: RetiredCode) => Promise<boolean>;
  switchFollowKey: (key: string, stillWanted?: () => boolean) => Promise<boolean>;
}

type StoredLocal = DeepReadonly<DeviceLocalState>;

const withoutRetired = (
  stored: StoredLocal,
  confirmed: readonly PendingRetire[],
): DeviceLocalState | undefined => {
  const pending = stored.syncPendingRetires ?? [];
  const left = pending.filter(
    (retire) => !confirmed.some((done) => done.mailboxId === retire.mailboxId),
  );
  if (left.length === pending.length) {
    return undefined;
  }
  const { syncPendingRetires: _pending, ...kept } = copyDeviceLocal(stored);
  return left.length > 0 ? { ...kept, syncPendingRetires: [...left] } : kept;
};

const withSharedCode = (
  stored: StoredLocal,
  code: SharedCode,
  replaced: RetiredCode | undefined,
): DeviceLocalState | undefined => {
  // Only the code this change replaces may be replaced: a code another tab stored meanwhile
  // would otherwise stay live with nothing left to retire it.
  const lane = stored.syncLane;
  if (lane?.kind !== "computer" || lane.code?.key !== replaced?.code.key) {
    return undefined;
  }
  const current = copyDeviceLocal(stored);
  return {
    ...current,
    syncLane: { code: { ...code }, kind: "computer" },
    syncPendingRetires: withRetire(current.syncPendingRetires, replaced?.retire),
  };
};

const withoutLane = (
  stored: StoredLocal,
  stopped: RetiredCode | undefined,
): DeviceLocalState | undefined => {
  const lane = stored.syncLane;
  const storedCode = lane?.kind === "computer" ? lane.code?.key : undefined;
  if (storedCode !== stopped?.code.key) {
    return undefined;
  }
  const {
    syncFreshness: _freshness,
    syncLane: _lane,
    syncReceipt: _receipt,
    ...kept
  } = copyDeviceLocal(stored);
  return {
    ...kept,
    syncPendingRetires: withRetire(kept.syncPendingRetires, stopped?.retire),
    trackingLane: "manual",
  };
};

const withFollowKey = (stored: StoredLocal, key: string): DeviceLocalState | undefined => {
  if (stored.syncLane?.kind !== "following") {
    return undefined;
  }
  const { syncReceipt: _receipt, ...kept } = copyDeviceLocal(stored);
  return { ...kept, syncLane: { key, kind: "following" } };
};

/** Applies lane changes through the store's locked local-only write. */
const syncLaneOperations = (
  writeLocal: (update: LocalPatch) => Promise<boolean>,
): SyncLaneOperations => ({
  /** Forgets the retires the relay has confirmed. */
  confirmRetired(confirmed: readonly PendingRetire[]): Promise<boolean> {
    return writeLocal((stored) => withoutRetired(stored, confirmed));
  },
  /**
   * Records the code the computer lane now shares. A code it replaces joins the pending retires
   * in the same write, so the old code is retired only once the new one is stored. Resolves
   * with whether that write landed.
   */
  setSharedCode(code: SharedCode, replaced?: RetiredCode): Promise<boolean> {
    return writeLocal((stored) => withSharedCode(stored, code, replaced));
  },
  /**
   * Returns the device to tracking by hand, keeping progress & history: only the receipt, the
   * lane, & its key go, and the tracking lane becomes `manual`. A code the computer shared joins
   * the pending retires in the same write, so it's retired only once leaving has landed. Resolves
   * with whether that write landed.
   */
  stopSyncing(stopped?: RetiredCode): Promise<boolean> {
    return writeLocal((stored) => withoutLane(stored, stopped));
  },
  /** Follows another code without leaving the lane; the next save applies with the usual rules. */
  switchFollowKey(key: string, stillWanted: () => boolean = () => true): Promise<boolean> {
    return writeLocal((stored) => (stillWanted() ? withFollowKey(stored, key) : undefined));
  },
});

export { stageSyncSave, stampedLocal, startLaneLocal, syncLaneOperations };
