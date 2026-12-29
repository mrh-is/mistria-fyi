import type { Stateful } from "#lib/utils/mutable.js";

import { PREFERENCES_STORAGE_KEY } from "../storage-keys.js";
import type { LiveProgress, ProgressRepositoryEnvironment } from "./contract.js";
import type { PersistenceState } from "./persistence-state.js";
import { deserializePreferences, serializePreferences } from "./preferences.js";

/** Reads & writes the preferences beside the progress. */
class StoredPreferences {
  readonly #environment: ProgressRepositoryEnvironment;
  #lastKnownValue: null | string = null;
  readonly #live: Stateful<LiveProgress>;
  readonly #persistence: Stateful<PersistenceState>;

  constructor(
    live: Stateful<LiveProgress>,
    environment: ProgressRepositoryEnvironment,
    persistence: Stateful<PersistenceState>,
  ) {
    this.#live = live;
    this.#environment = environment;
    this.#persistence = persistence;
  }

  /**
   * Adopts stored preferences. They're per-device conveniences, so a missing or unreadable value
   * falls back to defaults field by field instead of blocking anything.
   */
  #apply(value: null | string): void {
    this.#lastKnownValue = value;
    this.#live.preferences = deserializePreferences(value);
  }

  /** Reads the preferences at load, after which changes to them are saved. */
  load(): void {
    const result = this.#environment.read(PREFERENCES_STORAGE_KEY);
    if (result.ok) {
      this.#apply(result.value);
      this.#persistence.recordPreferencesRead();
    }
  }

  /**
   * Adopts what's stored now. Another tab's event can arrive after this tab has written something
   * newer, so its value isn't used; every tab then converges on the last write.
   */
  refresh(): void {
    const result = this.#environment.read(PREFERENCES_STORAGE_KEY);
    if (result.ok) {
      this.#apply(result.value);
    }
  }

  /** Adopts the stored value only if it changed since this tab last read or wrote it. */
  resync(): void {
    const result = this.#environment.read(PREFERENCES_STORAGE_KEY);
    if (result.ok && result.value !== this.#lastKnownValue) {
      this.#apply(result.value);
    }
  }

  save(): void {
    if (!this.#persistence.preferencesReady) {
      return;
    }
    const json = serializePreferences(this.#live.preferences);
    if (json !== this.#lastKnownValue && this.#environment.write(PREFERENCES_STORAGE_KEY, json)) {
      this.#lastKnownValue = json;
    }
  }
}

export { StoredPreferences };
