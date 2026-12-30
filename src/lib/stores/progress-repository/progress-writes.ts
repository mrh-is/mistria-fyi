import type { Stateful } from "#lib/utils/mutable.js";

import type { ProgressReadResult } from "../progress-storage.js";
import type { AdoptedProgress, LoadedProgress } from "../progress-storage/loaded-progress.js";
import {
  planLaneStart,
  planLocalPatch,
  planReplacement,
  planStoredWrite,
} from "../progress-writer.js";
import { PROGRESS_STORAGE_KEY, PROGRESS_WRITE_LOCK } from "../storage-keys.js";
import type {
  ProgressLocks,
  ProgressRepositoryEnvironment,
  ReplaceOptions,
  WriteIntent,
} from "./contract.js";
import { ImportWrites } from "./import-writes.js";
import type { StoredProgress } from "./stored-progress.js";
import { SyncWrites } from "./sync-writes.js";

type IntentOf<Kind extends WriteIntent["kind"]> = Extract<WriteIntent, { kind: Kind }>;
type StoredWrite = ReturnType<typeof planStoredWrite>;

/** The value re-read under the lock, before a write replaces it. */
interface StoredNow {
  readonly read: ProgressReadResult | undefined;
  readonly stored: null | string;
}

/** Writes progress, one intent at a time, under the progress Web Lock. */
class ProgressWrites {
  readonly #environment: ProgressRepositoryEnvironment;
  readonly imports: Stateful<ImportWrites>;
  readonly #store: Stateful<StoredProgress>;
  readonly #sync: Stateful<SyncWrites>;

  constructor(store: Stateful<StoredProgress>, environment: ProgressRepositoryEnvironment) {
    this.#store = store;
    this.#environment = environment;
    this.imports = new ImportWrites(store, (intent) => this.request(intent));
    this.#sync = new SyncWrites(store);
  }

  /**
   * Runs {@link #write} under the progress Web Lock, so no other tab writes between its re-read &
   * its write. Without Web Locks it runs at once: the read & write are synchronous, so only another
   * tab running in parallel in that same instant could slip between them.
   */
  request(intent: WriteIntent): Promise<boolean> {
    const locks = this.#environment.locks?.();
    if (!locks) {
      return Promise.resolve(this.#write(intent));
    }
    return this.#writeUnderLock(locks, intent);
  }

  async #writeUnderLock(locks: ProgressLocks, intent: WriteIntent): Promise<boolean> {
    let written = false;
    try {
      await locks.request(PROGRESS_WRITE_LOCK, () => {
        written = this.#write(intent);
      });
    } catch {
      // The lock couldn't be taken (e.g. a sandboxed frame); write as a browser without locks does.
      written = this.#write(intent);
    }
    return written;
  }

  /**
   * The one method that writes progress. It re-reads the stored value & validates it first, since
   * another tab may have written since this one last read:
   *
   * - A newer build's data blocks the write; nothing is overwritten.
   * - An `auto-save` adopts the other tab's value rather than writing a stale state over it. Its
   *   storage event may never arrive (e.g. while this page sat in the back/forward cache), and
   *   waiting would leave every later save comparing against a value no longer stored.
   * - A `replace` is the player's explicit choice, so it overwrites, once an unreadable value is
   *   safely copied to quarantine.
   * - A `merge` unions the captured import preview into the current stored progress, preserving
   *   both another tab's saved progress & this tab's unsaved edits.
   *
   * Cleared storage has nothing to conflict with, so it's written normally. Callers hold the
   * progress Web Lock (see {@link request}); only the pagehide flush calls it bare.
   * Returns whether this write's value is now stored.
   */
  #write(intent: WriteIntent): boolean {
    if (!this.#mayWrite(intent)) {
      return false;
    }
    const result = this.#environment.read(PROGRESS_STORAGE_KEY);
    if (!result.ok) {
      this.#store.persistence.reportUnavailable();
      return false;
    }
    return this.#writeOver(result.value, intent);
  }

  #mayWrite(intent: WriteIntent): boolean {
    const { persistence, timer } = this.#store;
    if (intent.kind === "auto-save" && intent.generation !== timer.generation) {
      return false;
    }
    if (persistence.ready || (intent.kind === "merge" && persistence.quarantineAvailable)) {
      return true;
    }
    if (intent.kind === "merge" && persistence.newerDataBlocked) {
      intent.settle({ kind: "newer-data" });
    }
    return false;
  }

  #writeOver(stored: null | string, intent: WriteIntent): boolean {
    const plan = planStoredWrite(intent.kind, stored, {
      known: this.#store.lastKnownValue,
      liveLane: this.#store.live.local.syncLane,
    });
    if (plan.kind === "preserve" || plan.kind === "ready") {
      return (
        (plan.kind === "ready" || this.#store.persistence.preserve(plan.value)) &&
        this.#perform(intent, { read: plan.read, stored })
      );
    }
    this.#refuse(plan, intent);
    return false;
  }

  /** Leaves the stored value in place, & takes it into memory or quarantine if this tab needs to. */
  #refuse(plan: Exclude<StoredWrite, { kind: "preserve" | "ready" }>, intent: WriteIntent): void {
    if (plan.kind === "quarantine") {
      this.#store.persistence.quarantine(plan.value);
      return;
    }
    if (plan.kind === "adopt") {
      this.#store.apply(plan.value);
    }
    if (intent.kind !== "merge") {
      return;
    }
    if (plan.kind === "sync-active") {
      intent.settle({ kind: "sync-active" });
    } else if (plan.newer) {
      intent.settle({ kind: "newer-data" });
    }
  }

  #perform(intent: WriteIntent, now: StoredNow): boolean {
    switch (intent.kind) {
      case "auto-save": {
        return this.#finish(this.#store.serialize(), now.stored);
      }
      case "local": {
        return this.#writeLocalPatch(intent, now);
      }
      case "merge": {
        return this.imports.write(intent, now.stored);
      }
      case "replace": {
        return this.#writeReplacement(intent, now);
      }
      case "staged": {
        return this.#writeStaged(intent, now);
      }
      case "sync": {
        return this.#sync.write(intent, now.stored);
      }
    }
  }

  #finish(json: string, stored: null | string): boolean {
    if (!this.#store.tryWrite(json, stored)) {
      return false;
    }
    this.#store.finishWrite(json);
    return true;
  }

  #writeReplacement(intent: IntentOf<"replace">, { read, stored }: StoredNow): boolean {
    const store = this.#store;
    const replacement = planReplacement(
      intent,
      read?.kind === "ok" ? read.loaded.local : undefined,
    );
    if (store.isNewest(intent.sequence)) {
      this.#showReplacement(intent, replacement.loaded);
    }
    if (!store.tryWrite(replacement.json, stored)) {
      return false;
    }
    if (store.isNewest(intent.sequence)) {
      store.pendingExplicitJson = undefined;
    }
    store.finishWrite(replacement.json);
    return true;
  }

  #showReplacement(intent: IntentOf<"replace">, loaded: Stateful<AdoptedProgress>): void {
    if (this.#hasLeftProgress(intent)) {
      this.#store.replaceLive(loaded);
    }
    this.#store.live.local = loaded.local;
  }

  /** Whether live progress no longer is, or shouldn't stay attached to, what the write captured. */
  #hasLeftProgress(intent: IntentOf<"replace">): boolean {
    const { progress } = this.#store.live.snapshot();
    return (
      progress !== intent.progress ||
      (!this.imports.isMerging(progress) && this.#store.serialize() === intent.json)
    );
  }

  /**
   * Writes a change to this device's `local` section alone, as a patch to the document stored when
   * the lock is held: its progress & the rest of `local` stay as stored, whichever tab wrote them.
   * Memory takes the new section only once it's stored, so it never holds a code or lane that
   * storage doesn't.
   */
  #writeLocalPatch({ update }: IntentOf<"local">, now: StoredNow): boolean {
    const store = this.#store;
    const base = this.#patchBase(now);
    const plan = base && planLocalPatch(base, update);
    if (!plan || !store.tryWrite(plan.json, now.stored)) {
      return false;
    }
    // Adopt another tab's newer progress only once the patch lands.
    if (now.read?.kind === "ok" && now.stored !== store.lastKnownValue) {
      store.takeOver(now.read.loaded);
    }
    store.live.local = plan.local;
    store.finishWrite(plan.json);
    return true;
  }

  /** The document a local patch applies to. An unreadable one has no `local` section to patch. */
  #patchBase({ read, stored }: StoredNow): LoadedProgress | undefined {
    if (read?.kind === "ok") {
      return read.loaded;
    }
    const { live } = this.#store;
    return stored === null ? { ...live.snapshot(), local: live.local } : undefined;
  }

  /** Installs a staged lane only after its progress, lane, & receipt are stored together. */
  #writeStaged(intent: IntentOf<"staged">, { read, stored }: StoredNow): boolean {
    if (!intent.guard()) {
      return false;
    }
    const { json, loaded } = planLaneStart(
      intent,
      read?.kind === "ok" ? read.loaded : undefined,
      this.#store.live.local,
    );
    return this.#store.writeAndTakeOver(json, loaded, stored);
  }

  /** Captures an explicit replacement now, rather than after the auto-save debounce. */
  replace({
    chooseManual = false,
    dropReceipt = false,
    keepLocal = true,
  }: ReplaceOptions = {}): void {
    const store = this.#store;
    store.timer.clear();
    const json = store.serialize();
    store.pendingExplicitJson = json;
    void this.request({
      chooseManual,
      dropReceipt,
      json,
      keepLocal,
      kind: "replace",
      progress: store.live.snapshot().progress,
      sequence: ++store.explicitSequence,
    });
  }

  /** Saves after the debounce, unless `json` is already stored. */
  schedule(json: string): void {
    const { lastKnownValue, persistence, timer } = this.#store;
    timer.clear();
    if (!persistence.ready || json === lastKnownValue) {
      return;
    }
    timer.start((generation) => {
      void this.request({ generation, kind: "auto-save" });
    });
  }

  /**
   * The pagehide flush. A page being hidden can't wait for a lock, so this keeps the synchronous
   * compare-before-write: it adopts another tab's value rather than overwriting it.
   */
  flush(): void {
    const { persistence, timer } = this.#store;
    if (!persistence.ready) {
      return;
    }
    timer.clear();
    this.#write({ generation: timer.generation, kind: "auto-save" });
  }
}

export { ProgressWrites };
