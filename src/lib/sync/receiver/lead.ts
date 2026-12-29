import { createDeferred } from "#lib/utils/deferred.js";

/** Held for as long as a tab leads. A queued tab takes over when the holder's page goes away. */
const RECEIVER_LOCK = "mistria-fyi:sync-receiver";

/** Decides which tab leads, through a Web Lock each open tab waits in line for. */
class ReceiverLead {
  #abort: AbortController | undefined;
  #leading = false;
  #release: (() => void) | undefined;

  get leading(): boolean {
    return this.#leading;
  }

  /** Whether this tab leads or is in line to. */
  get started(): boolean {
    return this.#abort !== undefined;
  }

  /** Gets in line, & calls `onlead` once this tab leads. */
  async start(locks: LockManager, onlead: () => void): Promise<void> {
    this.#abort = new AbortController();
    const { signal } = this.#abort;
    try {
      await locks.request(RECEIVER_LOCK, { signal }, () => {
        if (signal.aborted) {
          return;
        }
        this.#leading = true;
        onlead();
        const held = createDeferred<void>();
        this.#release = held.resolve;
        return held.promise;
      });
    } catch {
      // Aborted by `stop` while queued, or the lock isn't available in this frame.
    }
  }

  stop(): void {
    this.#abort?.abort();
    this.#abort = undefined;
    this.#release?.();
    this.#release = undefined;
    this.#leading = false;
  }
}

export { ReceiverLead };
