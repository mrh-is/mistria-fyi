import type { SyncAnswer, SyncResult } from "#lib/engine/sync-apply/contract.js";
import { progressImport, progressSyncing } from "#lib/progress/index.js";
import { updateHolds } from "#lib/pwa/update-holds.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { syncDiagnostics } from "../diagnostics.svelte.js";
import type { SyncApplyOutcome, SyncApplyRequest } from "../lane-state.js";
import type { ReadSave } from "../read-save.js";
import type { ReceiverStatus, SyncTell } from "./contract.js";
import type { ReceiverTabs } from "./tabs.js";

/** A read save waiting to apply, which a newer one replaces. */
interface Pending {
  readonly request: Pick<SyncApplyRequest, "gameDate" | "modified" | "receipt" | "wantsLane">;
  readonly save: ReadSave;
}

type FarmName = null | string | undefined;
type PrivateValues = Parameters<typeof syncDiagnostics.record>[2];

const tellOf = (result: SyncResult, outgoingFarm: FarmName): SyncTell | undefined => {
  const applied = result.differences.some(
    ({ applied: wrote, policy }) => wrote && policy === "apply-and-tell",
  );
  const kept = result.differences.some(({ policy }) => policy === "keep-local-and-tell");
  if (!applied && !kept && !result.farmSwitch) {
    return undefined;
  }
  return {
    applied,
    kept,
    ...(result.farmSwitch ? { switchedFrom: { farmName: outgoingFarm } } : {}),
  };
};

/** What the diagnostics must leave out, taken before the save applies over it. */
const privateValuesFor = ({ receipt }: Pending["request"]): PrivateValues => {
  const { lastImport } = progressImport;
  const lane = progressSyncing.syncLane;
  return {
    credentials: [
      receipt.mailboxId,
      lane?.kind === "following" ? lane.key : lane?.code?.key,
      lane?.kind === "computer" ? lane.code?.token : undefined,
    ],
    farmNames: [lastImport?.farmName],
    farmNumbers: [lastImport?.identity.saveNumber],
    playerNames: [lastImport?.playerName],
  };
};

/** The one save waiting to apply, & the questions it's waiting on. */
class WaitingSave {
  /** Trouble a read found while a question waited. */
  #afterQuestion: ReceiverStatus | undefined;
  #answers: Record<string, SyncAnswer> = {};
  #pending: Pending | undefined;
  readonly #tabs: Stateful<ReceiverTabs>;

  constructor(tabs: Stateful<ReceiverTabs>) {
    this.#tabs = tabs;
  }

  get exists(): boolean {
    return this.#pending !== undefined;
  }

  get receipt(): Pending["request"]["receipt"] | undefined {
    return this.#pending?.request.receipt;
  }

  replace(pending: Pending): void {
    this.#pending = pending;
  }

  clear(): void {
    this.#afterQuestion = undefined;
    this.#answers = {};
    this.#pending = undefined;
  }

  answer(id: string, value: SyncAnswer): void {
    this.#answers[id] = value;
  }

  /** Shows a status, unless a save is waiting on something that matters more. */
  reportUnlessWaiting(next: ReceiverStatus): void {
    if (!this.#pending) {
      this.#tabs.setStatus(next);
    }
  }

  /** Trouble a read found. A waiting question stays up, & the trouble comes out once it settles. */
  reportTrouble(next: ReceiverStatus): void {
    if (this.#pending) {
      this.#afterQuestion = next;
    } else {
      this.#tabs.setStatus(next);
    }
  }

  /** A newer read worked, so trouble an earlier one found is over. */
  forgetTrouble(): void {
    this.#afterQuestion = undefined;
  }

  /** Tries the waiting save with the answers so far; the store decides what that does. */
  async apply(): Promise<SyncApplyOutcome["kind"] | undefined> {
    const pending = this.#pending;
    if (!pending) {
      return undefined;
    }
    const outgoingFarm = progressImport.lastImport?.farmName;
    const outcome = await this.#writeAndRecord(pending);
    // A newer save arrived behind this one; it takes its own turn on the queue.
    const replaced = this.#pending?.save !== pending.save;
    if (outcome.kind === "applied") {
      this.#noteApplied(outcome.result, outgoingFarm, replaced);
    } else if (!replaced) {
      this.#noteUnapplied(outcome);
    }
    return outcome.kind;
  }

  async #writeAndRecord(pending: Pending): Promise<SyncApplyOutcome> {
    const privateValues = privateValuesFor(pending.request);
    const outcome = await this.#write(pending);
    // Optional diagnostics must not delay the receiver's status, tells, or next queued save.
    void syncDiagnostics.record(pending.save, outcome, privateValues);
    return outcome;
  }

  async #write({ request, save }: Pending): Promise<SyncApplyOutcome> {
    // An app update's reload waits until the apply has landed.
    const releaseHold = updateHolds.hold();
    try {
      return await progressSyncing.applySyncedSave({
        ...request,
        answers: this.#answers,
        day: save.day,
        extraction: save.extraction,
        metadata: save.metadata,
      });
    } catch {
      return { kind: "write-failed" };
    } finally {
      releaseHold();
    }
  }

  #noteApplied(result: SyncResult, outgoingFarm: FarmName, replaced: boolean): void {
    if (!replaced) {
      this.#pending = undefined;
    }
    this.#settle();
    const tell = tellOf(result, outgoingFarm);
    if (tell) {
      this.#tabs.tell(tell);
    }
  }

  #noteUnapplied(outcome: Exclude<SyncApplyOutcome, { kind: "applied" }>): void {
    switch (outcome.kind) {
      case "ask": {
        this.#tabs.setStatus({ kind: "asking", questions: outcome.questions });
        return;
      }
      case "skipped": {
        this.#pending = undefined;
        this.#settle();
        return;
      }
      case "stale": {
        this.#pending = undefined;
        return;
      }
      case "blocked":
      case "switch-failed":
      case "write-failed": {
        this.#tabs.setStatus({ kind: outcome.kind });
      }
    }
  }

  /** The save has settled, so the status is whatever the latest read found. */
  #settle(): void {
    this.#answers = {};
    this.#tabs.setStatus(this.#afterQuestion ?? { kind: "up-to-date" });
    this.#afterQuestion = undefined;
  }
}

export { WaitingSave };
