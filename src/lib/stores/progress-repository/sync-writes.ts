import type { Stateful } from "#lib/utils/mutable.js";

import { readProgressBlob } from "../progress-storage.js";
import { planSyncApply } from "../progress-writer.js";
import type { BackupReplacementQuestion } from "../progress-writer.js";
import type { WriteIntent } from "./contract.js";
import type { StoredProgress } from "./stored-progress.js";

type SyncIntent = Extract<WriteIntent, { kind: "sync" }>;
type SyncPlan = ReturnType<typeof planSyncApply>;

/** Applies synced saves, asking before one replaces a farm-switch backup. */
class SyncWrites {
  /** A replacement answer belongs to this exact backup & incoming farm, never just their names. */
  #backupReplacementQuestion: BackupReplacementQuestion | undefined;
  readonly #store: Stateful<StoredProgress>;

  constructor(store: Stateful<StoredProgress>) {
    this.#store = store;
  }

  /** Applies a synced save under the lock without unblocking quarantined or newer data. */
  write(intent: SyncIntent, stored: null | string): boolean {
    // Another tab's value is adopted first; otherwise this tab's unsaved edits count.
    if (stored !== null && stored !== this.#store.lastKnownValue) {
      this.#store.apply(stored);
    }
    const plan = this.#plan(intent);
    if (plan.kind === "outcome") {
      intent.settle(plan.outcome);
      return false;
    }
    if (plan.kind === "replace-backup") {
      this.#askToReplaceBackup(plan, intent);
      return false;
    }
    return this.#apply(plan, stored, intent);
  }

  #plan({ request }: SyncIntent): SyncPlan {
    const store = this.#store;
    const current = readProgressBlob(store.serialize(), "repair");
    if (current.kind !== "ok") {
      return { kind: "outcome", outcome: { kind: "write-failed" } };
    }
    const { local } = store.live;
    if (!request.wantsLane(local.syncLane)) {
      return { kind: "outcome", outcome: { kind: "stale" } };
    }
    return planSyncApply(current.loaded, request, {
      backupQuestion: this.#backupReplacementQuestion,
      fresh: store.live.emptyProgress(),
      local,
      now: Date.now(),
    });
  }

  #askToReplaceBackup(
    { farmName, savedAt, snapshot }: Extract<SyncPlan, { kind: "replace-backup" }>,
    { settle }: SyncIntent,
  ): void {
    let question = this.#backupReplacementQuestion;
    if (question?.snapshot !== snapshot) {
      // Compare the complete snapshot inside the lock, but send only a small ID between tabs.
      question = { id: `replace-backup:${crypto.randomUUID()}`, snapshot };
      this.#backupReplacementQuestion = question;
    }
    settle({
      kind: "ask",
      questions: [{ farmName, id: question.id, kind: "replace-backup", savedAt }],
    });
  }

  #apply(
    plan: Extract<SyncPlan, { kind: "write" }>,
    stored: null | string,
    { settle }: SyncIntent,
  ): boolean {
    if (!this.#store.writeAndTakeOver(plan.json, plan.loaded, stored)) {
      settle({ kind: plan.failure });
      return false;
    }
    settle({ kind: "applied", result: plan.result });
    return true;
  }
}

export { SyncWrites };
