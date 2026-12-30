import { QUARANTINE_STORAGE_KEY } from "../storage-keys.js";
import type {
  PersistenceFailureKind,
  PersistenceStatus,
  ProgressRepositoryEnvironment,
} from "./contract.js";

/** Whether progress can be saved, why not, & the unreadable value kept for recovery. */
class PersistenceState {
  #blocked = false;
  readonly #environment: ProgressRepositoryEnvironment;
  #failureGeneration = 0;
  #failureKind: PersistenceFailureKind = "unavailable";
  /** True while stored progress came from a newer build, which this one must leave untouched. */
  #newerDataBlocked = false;
  #preferencesReady = false;
  #quarantineAvailable = false;
  #ready = false;
  readonly #statusChanged: (status: PersistenceStatus) => void;
  #unreadableData: null | string = null;

  constructor(
    environment: ProgressRepositoryEnvironment,
    statusChanged: (status: PersistenceStatus) => void,
  ) {
    this.#environment = environment;
    this.#statusChanged = statusChanged;
  }

  get newerDataBlocked(): boolean {
    return this.#newerDataBlocked;
  }

  get preferencesReady(): boolean {
    return this.#preferencesReady;
  }

  /**
   * Whether an import may be written while blocked, since quarantine holds the old value. Other
   * writes wait for {@link enableAfterReplace}.
   */
  get quarantineAvailable(): boolean {
    return this.#quarantineAvailable;
  }

  get ready(): boolean {
    return this.#ready;
  }

  status(): PersistenceStatus {
    return {
      failureGeneration: this.#failureGeneration,
      failureKind: this.#failureKind,
      preferencesReady: this.#preferencesReady,
      ready: this.#ready,
      unreadableData: this.#unreadableData,
    };
  }

  #publish(): void {
    this.#statusChanged(this.status());
  }

  #fail(kind: PersistenceFailureKind): void {
    this.#failureKind = kind;
    this.#failureGeneration++;
    this.#publish();
  }

  reportUnavailable(): void {
    this.#fail("unavailable");
  }

  /** Blocks persistence because storage refused the read at load. */
  blockAtLoad(): void {
    this.#ready = false;
    this.#blocked = true;
    this.#quarantineAvailable = false;
    this.#fail("load-blocked");
  }

  /**
   * Blocks persistence without copying or touching the stored value: a newer build wrote it, so it
   * isn't unreadable, and an explicit replace mustn't overwrite it either.
   */
  blockForNewerData(): void {
    this.#ready = false;
    this.#blocked = true;
    this.#quarantineAvailable = false;
    this.#newerDataBlocked = true;
    this.#fail("newer-data");
  }

  /** Blocks persistence and keeps the unreadable value, in storage & memory, for recovery. */
  quarantine(value: string): void {
    this.#ready = false;
    this.#blocked = true;
    this.#newerDataBlocked = false;
    this.#quarantineAvailable = this.#environment.write(QUARANTINE_STORAGE_KEY, value);
    this.#unreadableData = value;
    this.#fail("unreadable");
  }

  /**
   * Copies an unreadable value to quarantine so a write can replace it. Returns whether the copy
   * was stored; if not, persistence is blocked instead.
   */
  preserve(value: string): boolean {
    if (!this.#environment.write(QUARANTINE_STORAGE_KEY, value)) {
      this.quarantine(value);
      return false;
    }
    this.#unreadableData = value;
    this.#publish();
    return true;
  }

  /** A blob quarantined on an earlier visit stays retrievable after the tracker moves on. */
  recallQuarantined(): void {
    const quarantined = this.#environment.read(QUARANTINE_STORAGE_KEY);
    if (quarantined.ok) {
      this.#unreadableData = quarantined.value;
    }
  }

  resume(): void {
    this.#blocked = false;
    this.#quarantineAvailable = false;
    this.#newerDataBlocked = false;
    this.#failureGeneration = 0;
    this.#ready = true;
    this.#publish();
  }

  enableAfterReplace(): void {
    if (!this.#blocked || !this.#quarantineAvailable) {
      return;
    }
    this.#blocked = false;
    this.#quarantineAvailable = false;
    this.#ready = true;
    this.#publish();
  }

  /** Clears the failure once a write is stored. */
  recordSaved(): void {
    this.#failureGeneration = 0;
    this.#publish();
  }

  recordPreferencesRead(): void {
    this.#preferencesReady = true;
    this.#publish();
  }

  dismissWarning(): void {
    if (this.#blocked) {
      this.#failureGeneration++;
    } else {
      this.#failureGeneration = 0;
    }
    this.#publish();
  }
}

export { PersistenceState };
