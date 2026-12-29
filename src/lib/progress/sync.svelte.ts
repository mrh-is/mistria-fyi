import type { SyncReceipt } from "#lib/engine/sync-apply.js";
import type { SyncFreshness } from "#lib/engine/sync-freshness.js";
import type { ProgressRepository } from "#lib/stores/progress-repository/contract.js";
import type { LoadedProgress, WorldState } from "#lib/stores/progress-storage/loaded-progress.js";
import { stageSyncSave, syncLaneOperations } from "#lib/sync/lane-operations.js";
import { copyDeviceLocal } from "#lib/sync/lane-state.js";
import type {
  DeviceLocalState,
  PendingRetire,
  SyncApplyOutcome,
  SyncApplyRequest,
  SyncApplyStamp,
  SyncLane,
  SyncedSave,
  TrackingLane,
} from "#lib/sync/lane-state.js";
import type { FarmIdentity } from "#lib/types/save-identity.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

interface SyncShell {
  readonly canStartTrackingByHand: boolean;
  chooseSync: () => void;
  readonly clockFarm: FarmIdentity | null;
  emptyProgress: () => Omit<LoadedProgress, "local">;
  readonly laneChoiceNeeded: boolean;
  readonly local: DeviceLocalState;
  readonly ready: boolean;
  readonly resetGeneration: number;
  takePendingHandEdit: () => (() => void) | undefined;
  readonly worldState: WorldState;
}

type LaneOperations = ReturnType<typeof syncLaneOperations>;

interface SyncFacade extends LaneOperations {
  /**
   * Applies a synced save in one immediate write: the settled progress, the receipt, & any
   * farm-switch backup land together or not at all, so the receipt advances only here. It never
   * unblocks a quarantined store or a newer build's data.
   */
  applySyncedSave: (request: SyncApplyRequest) => Promise<SyncApplyOutcome>;
  /** Drops the hand edit waiting for a tracking lane, so nothing is recorded. */
  cancelLaneChoice: () => void;
  /** Whether this guide still needs a choice between hand tracking & sync. */
  readonly canStartTrackingByHand: boolean;
  /** Keeps the first check-off while sync setup obtains the save that chooses its lane. */
  chooseSyncTracking: () => void;
  /**
   * Starts a syncing lane: erases progress & history, applies the lane's first save, & records the
   * lane, all in one write, so a setup that never gets this far leaves nothing behind. Any old
   * receipt & lane go, replaced by `stamp`'s; the farm-switch backup & pending retires stay.
   * Resolves with whether the write landed.
   */
  startSyncLane: (lane: SyncLane, save: SyncedSave, control?: SyncLaneStart) => Promise<boolean>;
  /**
   * Puts this device on the manual tracking lane, then runs the hand edit that was waiting for it.
   * Storage that can't keep the lane keeps nothing, so the edit is dropped; while persistence is
   * off, nothing is stored either way & the edit just runs. Resolves with whether the device may
   * now record by hand.
   */
  startTrackingByHand: () => Promise<boolean>;
  /**
   * True while stored progress can't be written (quarantined, from a newer build, or not loaded),
   * so no syncing lane may start.
   */
  readonly syncBlocked: boolean;
  /** When the last save came & the gaps learned between saves, while syncing. */
  readonly syncFreshness: DeepReadonly<SyncFreshness> | undefined;
  /** This device's sync lane, or `undefined` while it tracks by hand. */
  readonly syncLane: DeepReadonly<SyncLane> | undefined;
  /** Codes this device stopped sharing that the relay hasn't confirmed retired yet. */
  readonly syncPendingRetires: readonly DeepReadonly<PendingRetire>[];
  /** What this device last applied, which only `applySyncedSave` & a lane start advance. */
  readonly syncReceipt: DeepReadonly<SyncReceipt> | undefined;
  /**
   * How this device tracks, or `undefined` until it chooses. A sync lane always means syncing; a
   * stored `sync` without one can only be left over, and progress left behind is tracked by hand.
   */
  readonly trackingLane: TrackingLane | undefined;
  /** Whether a hand edit is waiting for the player to choose a tracking lane. */
  readonly trackingLaneNeeded: boolean;
}

interface SyncLaneStart {
  stamp?: SyncApplyStamp;
  stillWanted?: () => boolean;
}

/** Replaces progress with a synced save's & starts following it, all in one write. */
const startSyncLane =
  (
    repository: Pick<ProgressRepository, "clockBase" | "enableAfterReplace" | "write">,
    shell: SyncShell,
  ): SyncFacade["startSyncLane"] =>
  async (lane, save, { stamp, stillWanted } = {}) => {
    // Built aside from live state, which stays untouched until the write lands, so a lane start
    // that's cancelled or can't be stored never erases anything, even in a later save.
    const staged = shell.emptyProgress();
    staged.worldState = $state.snapshot(shell.worldState);
    stageSyncSave(staged, { ...save, metadata: $state.snapshot(save.metadata) });
    repository.enableAfterReplace();
    const written = await repository.write({
      clockBase: repository.clockBase,
      clockFarm: $state.snapshot(shell.clockFarm),
      day: { ...save.day },
      guard: stillWanted ?? ((): boolean => true),
      kind: "staged",
      lane: $state.snapshot(lane),
      ...(stamp ? { stamp } : {}),
      staged,
    });
    const pending = shell.takePendingHandEdit();
    if (written) {
      pending?.();
    }
    return written;
  };

const startTrackingByHand =
  (
    repository: Pick<ProgressRepository, "writeLocal">,
    shell: SyncShell,
  ): SyncFacade["startTrackingByHand"] =>
  async () => {
    const generation = shell.resetGeneration;
    const pending = shell.takePendingHandEdit();
    if (shell.ready) {
      const written = await repository.writeLocal((stored) => {
        if (generation !== shell.resetGeneration) {
          return;
        }
        return {
          ...copyDeviceLocal(stored),
          trackingLane: stored.syncLane ? "sync" : "manual",
        };
      });
      if (!written || generation !== shell.resetGeneration) {
        return false;
      }
    }
    pending?.();
    return true;
  };

export const createSyncFacade = (
  repository: Pick<ProgressRepository, "clockBase" | "enableAfterReplace" | "write" | "writeLocal">,
  shell: SyncShell,
): SyncFacade => ({
  ...syncLaneOperations(repository.writeLocal),
  async applySyncedSave(request: SyncApplyRequest): Promise<SyncApplyOutcome> {
    const settled: { outcome: SyncApplyOutcome } = { outcome: { kind: "blocked" } };
    await repository.write({
      kind: "sync",
      request,
      settle: (outcome) => {
        settled.outcome = outcome;
      },
    });
    return settled.outcome;
  },
  get canStartTrackingByHand(): boolean {
    return shell.canStartTrackingByHand;
  },
  cancelLaneChoice(): void {
    shell.takePendingHandEdit();
  },
  chooseSyncTracking: shell.chooseSync,
  startSyncLane: startSyncLane(repository, shell),
  startTrackingByHand: startTrackingByHand(repository, shell),
  get syncBlocked(): boolean {
    return !shell.ready;
  },
  get syncFreshness(): DeepReadonly<SyncFreshness> | undefined {
    return shell.local.syncFreshness;
  },
  get syncLane(): DeepReadonly<SyncLane> | undefined {
    return shell.local.syncLane;
  },
  get syncPendingRetires(): readonly DeepReadonly<PendingRetire>[] {
    return shell.local.syncPendingRetires ?? [];
  },
  get syncReceipt(): DeepReadonly<SyncReceipt> | undefined {
    return shell.local.syncReceipt;
  },
  get trackingLane(): TrackingLane | undefined {
    if (shell.local.syncLane) {
      return "sync";
    }
    return shell.local.trackingLane === undefined ? undefined : "manual";
  },
  get trackingLaneNeeded(): boolean {
    return shell.laneChoiceNeeded;
  },
});
