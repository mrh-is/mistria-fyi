import type { Mutable, Stateful } from "#lib/utils/mutable.js";

import { readProgressBlob } from "../progress-storage.js";
import type { AdoptedProgress, LoadedProgress } from "../progress-storage/loaded-progress.js";
import { serializeStoredProgress } from "../progress-storage/serialize.js";
import { PROGRESS_STORAGE_KEY } from "../storage-keys.js";
import type { LiveProgress, ProgressRepositoryEnvironment } from "./contract.js";
import type { PersistenceState } from "./persistence-state.js";
import { SaveTimer } from "./save-timer.js";

type ExternalProgress = Omit<LoadedProgress, "local">;

/** The stored progress as this tab last knew it, & the live progress built on it. */
class StoredProgress {
  readonly #environment: ProgressRepositoryEnvironment;
  /** Numbers each explicit replacement, so an older write can tell that a newer one was asked for. */
  explicitSequence = 0;
  #lastKnownValue: null | string = null;
  /** The clock still in memory after a missing or unreadable value replaces the stored blob. */
  #lastReadableValue: null | string = null;
  readonly #listeners = new Set<(loaded: Mutable<ExternalProgress>) => void>();
  readonly live: Stateful<LiveProgress>;
  /**
   * The newest explicit write's payload until it's written. Memory builds on it meanwhile, so it,
   * not the stored value, is the base the next import's history merges against.
   */
  pendingExplicitJson: string | undefined;
  readonly persistence: Stateful<PersistenceState>;
  readonly timer = new SaveTimer();

  constructor(
    live: Stateful<LiveProgress>,
    environment: ProgressRepositoryEnvironment,
    persistence: Stateful<PersistenceState>,
  ) {
    this.live = live;
    this.#environment = environment;
    this.persistence = persistence;
  }

  get lastKnownValue(): null | string {
    return this.#lastKnownValue;
  }

  get lastReadableValue(): null | string {
    return this.#lastReadableValue;
  }

  /** Whether no newer explicit replacement has been asked for since `sequence` was captured. */
  isNewest(sequence: number): boolean {
    return sequence === this.explicitSequence;
  }

  serialize(): string {
    return serializeStoredProgress(this.live.snapshot(), this.live.local);
  }

  onExternalChange(listener: (loaded: Mutable<ExternalProgress>) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  replaceLive(loaded: Mutable<ExternalProgress>): void {
    for (const listener of this.#listeners) {
      listener(loaded);
    }
  }

  /** Replaces live progress, dropping any save still waiting to write what it replaced. */
  takeOver(loaded: Mutable<ExternalProgress>): void {
    this.timer.clear();
    this.pendingExplicitJson = undefined;
    this.replaceLive(loaded);
  }

  /** Writes `json` unless it's already `stored`. Returns whether it's stored now. */
  tryWrite(json: string, stored: null | string): boolean {
    if (json === stored || this.#environment.write(PROGRESS_STORAGE_KEY, json)) {
      return true;
    }
    this.persistence.reportUnavailable();
    return false;
  }

  /** Records a write as the value later ones compare against. */
  finishWrite(json: string): void {
    this.#lastKnownValue = json;
    this.#lastReadableValue = json;
    this.persistence.recordSaved();
  }

  /** Writes `json`, then makes `loaded`, which it holds, the live progress. */
  writeAndTakeOver(
    json: string,
    loaded: Stateful<AdoptedProgress>,
    stored: null | string,
  ): boolean {
    if (!this.tryWrite(json, stored)) {
      return false;
    }
    this.takeOver(loaded);
    this.live.local = loaded.local;
    this.finishWrite(json);
    return true;
  }

  /** Takes what storage returned at load. */
  load(storedResult: ReturnType<ProgressRepositoryEnvironment["read"]>): void {
    if (!storedResult.ok) {
      this.persistence.blockAtLoad();
      return;
    }
    this.persistence.recallQuarantined();
    const stored = storedResult.value;
    this.#lastKnownValue = stored;
    if (stored === null) {
      this.persistence.resume();
    } else {
      this.#adopt(stored);
    }
  }

  /** Takes a value another tab stored, or cleared, in place of this tab's. */
  apply(value: null | string): void {
    this.timer.clear();
    this.#lastKnownValue = value;
    // Memory now builds on the adopted value, not on any write still waiting for the lock.
    this.pendingExplicitJson = undefined;
    if (value !== null) {
      this.#adopt(value);
    } else if (this.persistence.newerDataBlocked) {
      // Another tab cleared the newer data, so there's nothing left to protect.
      this.persistence.resume();
    }
  }

  /** Hydrates from a stored value under the repair policy, or blocks persistence if it can't. */
  #adopt(value: string): void {
    const result = readProgressBlob(value, "repair");
    if (result.kind === "ok") {
      this.#lastReadableValue = value;
      this.replaceLive(result.loaded);
      this.live.local = result.loaded.local;
      this.persistence.resume();
    } else if (result.kind === "newer") {
      this.persistence.blockForNewerData();
    } else {
      this.persistence.quarantine(value);
    }
  }

  /** Adopts the stored value only if it changed since this tab last read or wrote it. */
  resync(): void {
    const result = this.#environment.read(PROGRESS_STORAGE_KEY);
    if (result.ok && result.value !== this.#lastKnownValue) {
      this.apply(result.value);
    }
  }

  readStored(): null | string {
    const result = this.#environment.read(PROGRESS_STORAGE_KEY);
    return result.ok ? result.value : this.#lastKnownValue;
  }

  dispose(): void {
    this.timer.clear();
    this.#listeners.clear();
  }
}

export { StoredProgress };
