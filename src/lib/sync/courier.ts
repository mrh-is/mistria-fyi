/**
 * The gaming computer's side of sync: it watches the save, applies each new one to this device's own
 * tracker, &, once a code is shared, prunes, seals, & uploads it. See `docs/sync.md` § The courier.
 *
 * Applying & uploading run side by side & neither waits on the other, so a question behind the
 * fullscreen game, a blocked store, or a failed apply never holds an upload back. The upload counter
 * & the last upload live under their own storage key, for the same reason.
 *
 * Every read, apply, & upload attempt takes its turn on one queue, under an update hold, so a waiting
 * app update reloads the page right after an upload lands & never during one.
 */

import { progressSyncing } from "#lib/progress/index.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { IDLE_COURIER } from "./courier/contract.js";
import type { Courier, CourierOptions, CourierStatus } from "./courier/contract.js";
import { CourierLead } from "./courier/lead.js";
import { mirrorCode, sharedCode } from "./courier/ledger.js";
import { SaveReader } from "./courier/save-reader.js";
import { SaveWatcher } from "./courier/save-watcher.js";
import { CourierSession } from "./courier/session.js";
import { SaveUploads } from "./courier/uploads.js";
import { indexedDbHandleStore } from "./save-source.js";
import type { SaveHandleStore, SaveSource } from "./save-source.js";

class SaveCourier implements Courier {
  /** Running on the ledger's copy of the code, with no lane to read. */
  #blockedLane = false;
  #inLane = false;
  #lastReceipt: unknown;
  #latestTake = 0;
  #started = false;
  /** How many {@link Courier.take} calls are under way. */
  #taking = 0;
  readonly #handles: SaveHandleStore;
  readonly #lead: CourierLead;
  readonly #reader: SaveReader;
  readonly #session: Stateful<CourierSession>;
  readonly #uploads: Stateful<SaveUploads>;
  readonly #watcher: Stateful<SaveWatcher>;

  constructor(options: CourierOptions) {
    this.#handles = options.handles ?? indexedDbHandleStore;
    const session = new CourierSession(options);
    this.#session = session;
    this.#watcher = new SaveWatcher(session, options, () => this.#reader.readAndHandle("change"));
    this.#uploads = new SaveUploads(session, options, () => this.#reader.readAndHandle("check"));
    this.#reader = new SaveReader(session, options, {
      uploads: this.#uploads,
      watcher: this.#watcher,
    });
    this.#lead = new CourierLead(options, {
      onbusy: () => {
        session.setStatus({ source: "unknown", trouble: "other-window" });
      },
      onlead: () => {
        this.#beginLead();
      },
      onlost: () => {
        this.#loseLead();
      },
    });
  }

  get status(): CourierStatus {
    return this.#session.status;
  }

  check(): Promise<void> {
    if (!this.#session.leading) {
      return Promise.resolve();
    }
    return this.#session.enqueue(() => this.#reader.readAndHandle("check"));
  }

  async reallow(): Promise<void> {
    const { source } = this.#watcher;
    if (source?.kind !== "handle") {
      return;
    }
    const granted = await source.handle.requestPermission?.({ mode: "read" });
    if (granted === undefined || granted === "granted") {
      await this.check();
    }
  }

  resume(): void {
    // Alt-tabbing back mustn't spend a counter, or a create, on an answer that won't change.
    const { upload } = this.status;
    if (upload !== "refused" && upload !== "update") {
      this.retry();
    }
  }

  retry(): void {
    if (!this.#session.leading) {
      return;
    }
    this.#uploads.resetRetry();
    void this.#session.enqueue(async () => {
      await (this.#uploads.waiting ? this.#uploads.retryWaiting() : this.#watcher.poll());
    });
  }

  start(): void {
    this.#started = true;
    this.update();
  }

  stop(): void {
    this.#started = false;
    this.#letGo();
    this.#session.setStatus({ trouble: undefined });
  }

  async take(source: SaveSource): Promise<void> {
    this.#taking += 1;
    this.#latestTake += 1;
    const mine = this.#latestTake;
    this.#watcher.replace(source);
    this.#reader.forget();
    try {
      await this.#follow(source, () => mine === this.#latestTake);
    } finally {
      this.#taking -= 1;
    }
  }

  update(): void {
    const { syncLane: lane } = progressSyncing;
    const receiptCleared = this.#noteReceipt();
    mirrorCode();
    const blocked = lane === undefined && progressSyncing.syncBlocked && sharedCode() !== undefined;
    const unblocked = this.#blockedLane && !blocked;
    this.#blockedLane = blocked;
    if (lane?.kind === "computer" || blocked) {
      this.#inLane = true;
      this.#keepUp(receiptCleared || unblocked);
    } else {
      this.#leaveLane();
    }
  }

  /** Returns whether a reset removed the receipt since the last look. */
  #noteReceipt(): boolean {
    const { syncReceipt: receipt } = progressSyncing;
    const cleared = this.#lastReceipt !== undefined && receipt === undefined;
    this.#lastReceipt = receipt;
    return cleared;
  }

  /** Seeks the lead if it's needed, or reads the save again if its code or the store changed. */
  #keepUp(appliesAgain: boolean): void {
    if (!this.#started) {
      return;
    }
    if (!this.#session.leading) {
      this.#lead.seek();
      return;
    }
    if (this.#uploads.adoptCode()) {
      // A new code gets the current save at once, whatever the old one was sending.
      if (sharedCode() !== undefined) {
        void this.check();
      }
    } else if (appliesAgain) {
      // A reset removed the receipt, or the store can take a save again, so the current one applies.
      void this.#session.enqueue(() => this.#reader.readAndHandle("force"));
    }
  }

  #leaveLane(): void {
    if (!this.#inLane) {
      return;
    }
    this.#inLane = false;
    this.#letGo();
    this.#watcher.source = undefined;
    this.#reader.forget();
    void this.#handles.clear();
    this.#session.setStatus(IDLE_COURIER);
  }

  /** Follows a taken save file, giving way as soon as `isLatest` says a newer one was taken. */
  async #follow(source: SaveSource, isLatest: () => boolean): Promise<void> {
    if (!(await this.#remember(source, isLatest))) {
      return;
    }
    if (!this.#session.leading) {
      await this.#lead.steal();
    }
    if (isLatest()) {
      this.#watcher.stop();
      this.#startWatching();
      await this.#session.enqueue(() => this.#reader.readAndHandle("check"));
    }
  }

  /** Stores the handle for the next visit. Returns whether the save file should still be followed. */
  async #remember(source: SaveSource, isLatest: () => boolean): Promise<boolean> {
    // A paste that gave only a file means the old handle isn't this save file anymore.
    await (source.kind === "handle" ? this.#handles.save(source.handle) : this.#handles.clear());
    if (!isLatest()) {
      return false;
    }
    // The lane ended while that was stored, so nothing should be left behind.
    if (progressSyncing.syncLane?.kind !== "computer") {
      this.#watcher.source = undefined;
      await this.#handles.clear();
      return false;
    }
    return true;
  }

  #startWatching(): void {
    this.#session.setStatus({ source: this.#watcher.sourceKind, trouble: undefined });
    this.#watcher.startPolling();
  }

  #beginLead(): void {
    this.#session.leading = true;
    this.#uploads.begin();
    void this.#session.enqueue(() => this.#resumeWatching());
  }

  /** Picks the stored save file back up, unless one was dropped meanwhile, which is newer. */
  async #resumeWatching(): Promise<void> {
    if (!this.#watcher.source) {
      const isCurrent = this.#session.checkpoint();
      const handle = await this.#handles.load();
      if (!isCurrent()) {
        return;
      }
      if (handle) {
        this.#watcher.source ??= { handle, kind: "handle" };
      }
    }
    // A save file arriving right now brings its own read.
    if (this.#taking === 0) {
      this.#startWatching();
      await this.#reader.readAndHandle("check");
    }
  }

  /** Another window stole the lead, or the lock failed: this window waits its turn again. */
  #loseLead(): void {
    if (this.#session.leading) {
      this.#endLead();
      this.#watcher.source = undefined;
    }
    if (this.#started && this.#inLane) {
      this.#lead.seek();
    }
  }

  #letGo(): void {
    this.#lead.letGo();
    this.#endLead();
  }

  #endLead(): void {
    this.#session.end();
    this.#watcher.end();
    this.#uploads.end();
  }
}

const createCourier = (options: CourierOptions): Courier => new SaveCourier(options);

export { createCourier };
