const PERSIST_DEBOUNCE_MS = 300;

/** Delays auto-saves, and marks one stale once anything newer replaces what it would write. */
class SaveTimer {
  #generation = 0;
  #timeout: ReturnType<typeof setTimeout> | undefined;

  /** Identifies the save scheduled now; an auto-save carrying an older one is out of date. */
  get generation(): number {
    return this.#generation;
  }

  /** Cancels the scheduled save, along with any auto-save still waiting for the lock. */
  clear(): void {
    this.#generation++;
    if (this.#timeout !== undefined) {
      clearTimeout(this.#timeout);
    }
    this.#timeout = undefined;
  }

  /** Calls `save` with the current generation after the debounce. */
  start(save: (generation: number) => void): void {
    this.#timeout = setTimeout(() => {
      this.#timeout = undefined;
      save(this.#generation);
    }, PERSIST_DEBOUNCE_MS);
  }
}

export { PERSIST_DEBOUNCE_MS, SaveTimer };
