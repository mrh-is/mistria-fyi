import type { Stateful } from "#lib/utils/mutable.js";
import { MS_PER_SECOND } from "#lib/utils/units.js";

import type { RelayFailure } from "../follow/relay-client.js";
import type { CourierSession } from "./session.js";

const FIRST_RETRY_MS = 5000;

const MAX_RETRY_MS = 300_000;

/** Times the next upload attempt, waiting twice as long after each one that gets no answer. */
class UploadRetry {
  #delay: number;
  /** Bumped when the courier gives up, so a retry already timed or queued sends nothing. */
  #epoch = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #firstMs: number;
  readonly #retry: () => Promise<void>;
  readonly #session: Stateful<CourierSession>;

  /** `retry` sends whatever waits. It runs on the session's queue. */
  constructor(
    session: Stateful<CourierSession>,
    firstMs: number | undefined,
    retry: () => Promise<void>,
  ) {
    this.#session = session;
    this.#firstMs = firstMs ?? FIRST_RETRY_MS;
    this.#delay = this.#firstMs;
    this.#retry = retry;
  }

  /** Cancels the timed attempt, & keeps how long the next one would wait. */
  clear(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** Cancels the timed attempt, & goes back to the shortest wait. */
  reset(): void {
    this.#delay = this.#firstMs;
    this.clear();
  }

  /** Cancels every attempt, including one already on the queue. */
  abandon(): void {
    this.#epoch += 1;
    this.reset();
  }

  /** A relay that said no for now: what the player sees, & when to ask again. */
  waitOut(failure: RelayFailure): void {
    this.#session.log(`upload-${failure.kind}`);
    switch (failure.kind) {
      case "paused": {
        this.#session.setStatus({ upload: "paused" });
        // It lifts by itself, so the retry waits for that, or at most the usual longest gap.
        this.#scheduleAfterPause(failure.until);
        return;
      }
      case "rate-limited": {
        // Uploading about once a minute is the relay's own limit, not trouble worth showing.
        const { retryAfterSeconds: seconds } = failure;
        this.#schedule(seconds === undefined ? undefined : seconds * MS_PER_SECOND);
        return;
      }
      case "unreachable": {
        this.#session.setStatus({ upload: "unreachable" });
        this.#schedule();
      }
    }
  }

  /** Tries again after `afterMs`, or after the next backoff step when the relay gave no time. */
  #schedule(afterMs?: number): void {
    this.clear();
    const epoch = this.#epoch;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#session.enqueue(async () => {
        if (epoch === this.#epoch) {
          await this.#retry();
        }
      });
    }, afterMs ?? this.#delay);
    if (afterMs === undefined) {
      this.#delay = Math.min(this.#delay * 2, MAX_RETRY_MS);
    }
  }

  /** Tries again once a pause lifts, within the usual shortest & longest gaps. */
  #scheduleAfterPause(until: number | undefined): void {
    if (until === undefined) {
      this.#schedule(MAX_RETRY_MS);
      return;
    }
    const left = Math.min(until - Date.now(), MAX_RETRY_MS);
    this.#schedule(Math.max(this.#firstMs, left));
  }
}

export { UploadRetry };
