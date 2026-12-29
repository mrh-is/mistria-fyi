import { createDeferred } from "#lib/utils/deferred.js";

import type { CourierOptions } from "./contract.js";

/** Held for as long as a window is the profile's courier. */
const COURIER_LOCK = "mistria-fyi:sync-courier";

const defaultLocks = (): LockManager | undefined => {
  const { navigator } = globalThis as { navigator?: { locks?: LockManager } };
  return navigator?.locks;
};

interface LeadEvents {
  /** Another window has the lead, so this one waits its turn. */
  readonly onbusy: () => void;
  /** This window leads from now on. */
  readonly onlead: () => void;
  /** Another window stole the lead, or the lock failed. */
  readonly onlost: () => void;
}

/** Decides which window is the courier, through a Web Lock that a newer save file can steal. */
class CourierLead {
  #abort: AbortController | undefined;
  /** Resolves the {@link CourierLead.steal} that's still waiting. */
  #arrived: (() => void) | undefined;
  /** Orphans any lock request a newer decision replaced. */
  #attempts = 0;
  #release: (() => void) | undefined;
  #seeking = false;
  readonly #events: LeadEvents;
  readonly #locks: () => LockManager | undefined;

  constructor({ locks = defaultLocks }: CourierOptions, events: LeadEvents) {
    this.#locks = locks;
    this.#events = events;
  }

  /** Asks for the lead, & waits in line for it if another window has it. */
  seek(): void {
    if (this.#seeking) {
      return;
    }
    const locks = this.#locks();
    // Without Web Locks nothing can coordinate windows, & extra uploads only spend a counter.
    if (!locks) {
      this.#begin();
      return;
    }
    this.#seeking = true;
    this.#attempts += 1;
    void this.#attempt((attempt) => this.#waitInLine(locks, attempt));
  }

  /** Takes the lead from whichever window has it. Resolves once this one does, or gives way. */
  steal(): Promise<void> {
    const locks = this.#locks();
    if (!locks) {
      this.#begin();
      return Promise.resolve();
    }
    this.#leaveLine();
    this.#seeking = true;
    const arrival = this.#nextArrival();
    void this.#attempt(async () => {
      await this.#request(locks, { steal: true });
    });
    return arrival;
  }

  /** Stops leading, or stops waiting to. */
  letGo(): void {
    this.#leaveLine();
    this.#release?.();
    this.#release = undefined;
    this.#seeking = false;
  }

  /** Drops any lock request still waiting, & orphans any other. */
  #leaveLine(): void {
    this.#attempts += 1;
    this.#abort?.abort();
    this.#abort = undefined;
  }

  #nextArrival(): Promise<void> {
    // A take already waiting gives way to this one, which is newer.
    this.#arrived?.();
    const arrived = createDeferred<void>();
    this.#arrived = arrived.resolve;
    return arrived.promise;
  }

  #begin(): void {
    this.#seeking = false;
    this.#abort = undefined;
    this.#events.onlead();
    this.#arrived?.();
    this.#arrived = undefined;
  }

  async #waitInLine(locks: LockManager, attempt: number): Promise<void> {
    const taken = await this.#request(locks, { ifAvailable: true });
    if (taken && attempt === this.#attempts) {
      this.#events.onbusy();
      this.#abort = new AbortController();
      await this.#request(locks, { signal: this.#abort.signal });
    }
  }

  /** Runs `work`, which rejects when the lock fails or another window steals it: the lead is lost. */
  async #attempt(work: (attempt: number) => Promise<void>): Promise<void> {
    const attempt = this.#attempts;
    try {
      await work(attempt);
    } catch {
      if (attempt === this.#attempts) {
        this.#seeking = false;
        this.#release = undefined;
        this.#events.onlost();
      }
    }
  }

  /**
   * Runs one lock request, holding the lock until this window stops leading. Resolves `true` if the
   * lock was taken.
   */
  async #request(locks: LockManager, options: Readonly<LockOptions>): Promise<boolean> {
    const attempt = this.#attempts;
    let denied = false;
    await locks.request(COURIER_LOCK, options, (lock) => {
      if (attempt !== this.#attempts) {
        return;
      }
      if (!lock) {
        denied = true;
        return;
      }
      this.#begin();
      const held = createDeferred<void>();
      this.#release = held.resolve;
      return held.promise;
    });
    return denied;
  }
}

export { CourierLead };
