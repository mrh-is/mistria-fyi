import { updateHolds } from "#lib/pwa/update-holds.js";

import { syncDiagnostics } from "../diagnostics.svelte.js";
import { IDLE_COURIER } from "./contract.js";
import type { CourierOptions, CourierStatus, UploadLogOutcome } from "./contract.js";

/** The results a retry can hit over & over while the relay is away, which are logged once a run. */
const WAITS: ReadonlySet<UploadLogOutcome> = new Set<UploadLogOutcome>([
  "upload-paused",
  "upload-rate-limited",
  "upload-unreachable",
]);

const defaultLog = (outcome: UploadLogOutcome): void => {
  syncDiagnostics.status(outcome);
};

/** What every part of the courier shares: its status, its one queue, & whether this window leads. */
class CourierSession {
  /** Whether this window is the profile's courier, so it may watch, apply, & upload. */
  leading = false;
  /** Bumped whenever leading ends, so anything still running can't act on what it found. */
  #generation = 0;
  /** The last upload result logged, so a retry that has to wait the same way again isn't. */
  #lastLogged: undefined | UploadLogOutcome;
  #queue: Promise<void> = Promise.resolve();
  #status: CourierStatus = IDLE_COURIER;
  readonly #holds: NonNullable<CourierOptions["holds"]>;
  readonly #onstatus: CourierOptions["onstatus"];
  readonly #record: NonNullable<CourierOptions["log"]>;

  constructor({ holds = updateHolds, log = defaultLog, onstatus }: CourierOptions) {
    this.#holds = holds;
    this.#onstatus = onstatus;
    this.#record = log;
  }

  get status(): CourierStatus {
    return this.#status;
  }

  setStatus(next: Partial<CourierStatus>): void {
    this.#status = { ...this.#status, ...next };
    this.#onstatus?.(this.#status);
  }

  /** Returns a check for whether the lead that's running now is still the one running. */
  checkpoint(): () => boolean {
    const current = this.#generation;
    return () => current === this.#generation;
  }

  log(outcome: UploadLogOutcome): void {
    if (outcome === this.#lastLogged && WAITS.has(outcome)) {
      return;
    }
    this.#lastLogged = outcome;
    try {
      this.#record(outcome);
    } catch {
      // Diagnostics must never hold up an upload.
    }
  }

  /** Runs a task after the ones before it, under an update hold, unless leading ends first. */
  enqueue(task: () => Promise<void>): Promise<void> {
    this.#queue = this.#runAfter(this.#queue, task);
    return this.#queue;
  }

  /** Leading ended: nothing queued or running for it may act anymore. */
  end(): void {
    this.#generation += 1;
    this.leading = false;
    this.#lastLogged = undefined;
  }

  async #runAfter(previous: Promise<void>, task: () => Promise<void>): Promise<void> {
    const isCurrent = this.checkpoint();
    await previous;
    if (!isCurrent()) {
      return;
    }
    const releaseHold = this.#holds.hold();
    try {
      await task();
    } catch {
      // A failed task doesn't stop the ones behind it; the next read or retry starts over.
    } finally {
      releaseHold();
    }
  }
}

export { CourierSession };
