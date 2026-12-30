import type { ProgressState } from "#lib/types/user-progress.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { planManualImport } from "../progress-import-write.js";
import type { ManualImport, ManualImportOutcome } from "../progress-import-write.js";
import type { WriteIntent } from "./contract.js";
import type { StoredProgress } from "./stored-progress.js";

type MergeIntent = Extract<WriteIntent, { kind: "merge" }>;
type MergePlan = Exclude<ReturnType<typeof planManualImport>, { kind: "ask" }>;

/** Merges a manually imported save into the stored progress, one import at a time. */
class ImportWrites {
  /** The live progress a pending import captured. Keep it attached while a queued reset lands. */
  #pendingProgress: ProgressState | undefined;
  readonly #request: (intent: MergeIntent) => Promise<boolean>;
  readonly #store: Stateful<StoredProgress>;

  constructor(store: Stateful<StoredProgress>, request: (intent: MergeIntent) => Promise<boolean>) {
    this.#store = store;
    this.#request = request;
  }

  /** Whether an import still waiting to merge captured this progress. */
  isMerging(progress: ProgressState): boolean {
    return progress === this.#pendingProgress;
  }

  /** Checks both farms under the write lock before applying or exposing any imported progress. */
  write(intent: MergeIntent, stored: null | string): boolean {
    const plan = planManualImport(intent, stored, this.#laterEdits(intent));
    if (plan.kind === "ask") {
      intent.settle(plan);
      return false;
    }
    if (!this.#applyMerge(plan, intent, stored)) {
      return false;
    }
    intent.settle({ kind: "applied", result: plan.result });
    return true;
  }

  #applyMerge(plan: MergePlan, intent: MergeIntent, stored: null | string): boolean {
    const store = this.#store;
    if (!store.tryWrite(plan.json, stored)) {
      return false;
    }
    if (store.isNewest(intent.sequence)) {
      store.timer.clear();
      store.replaceLive(plan.live);
      store.live.local = plan.local;
    }
    store.persistence.enableAfterReplace();
    store.finishWrite(plan.json);
    return true;
  }

  /** What the player changed, if anything, after an import captured the progress it merges into. */
  #laterEdits(intent: MergeIntent): Parameters<typeof planManualImport>[2] {
    if (!this.#store.isNewest(intent.sequence) || this.#store.serialize() === intent.before) {
      return undefined;
    }
    const { live, lastReadableValue } = this.#store;
    const { progress, worldState: clock } = live.snapshot();
    return progress === intent.progress
      ? { clock, progress: { history: live.historySnapshot(), progress } }
      : { clock, clockBase: lastReadableValue };
  }

  async merge(
    imported: Partial<ProgressState>,
    options: ManualImport["options"],
  ): Promise<ManualImportOutcome> {
    if (this.#store.live.local.syncLane) {
      return { kind: "sync-active" };
    }
    if (this.#pendingProgress) {
      return { kind: "busy" };
    }
    const { progress } = this.#store.live.snapshot();
    this.#pendingProgress = progress;
    try {
      return await this.#requestMerge(progress, imported, options);
    } finally {
      this.#pendingProgress = undefined;
    }
  }

  async #requestMerge(
    progress: ProgressState,
    imported: Partial<ProgressState>,
    options: ManualImport["options"],
  ): Promise<ManualImportOutcome> {
    const store = this.#store;
    const settled: { outcome: ManualImportOutcome } = { outcome: { kind: "write-failed" } };
    await this.#request({
      base: store.pendingExplicitJson ?? store.lastKnownValue,
      before: store.serialize(),
      fallbackClockBase: store.lastReadableValue,
      imported: structuredClone(imported),
      kind: "merge",
      options: structuredClone(options),
      progress,
      sequence: store.explicitSequence,
      settle: (outcome) => {
        settled.outcome = outcome;
      },
    });
    return settled.outcome;
  }
}

export { ImportWrites };
