/**
 * Receiving saves: one tab leads (a held Web Lock), listens to the followed mailbox, & applies each
 * new save through the store's single write path. The gaming computer's courier hands its own saves
 * to {@link Receiver.applyLocalSave}, which takes the same path without the relay. See
 * `docs/sync.md` § Followers.
 *
 * Nothing here writes. The store settles each save inside its write lock, against the progress as it
 * stands then, & advances the receipt in that same write; a crash before it applies the latest
 * envelope again on the next open, & one after it skips that envelope by the receipt. A quarantined
 * store or a newer build's data is never applied to, & never unblocked from here, so whatever the
 * courier uploads is unaffected.
 */

import type { SyncAnswer } from "#lib/engine/sync-apply/contract.js";
import { progressSyncing } from "#lib/progress/index.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { syncDiagnostics } from "./diagnostics.svelte.js";
import type { ReadSave } from "./read-save.js";
import { readSaveFile, stampOf } from "./read-save.js";
import type {
  LocalSaveResult,
  Receiver,
  ReceiverOptions,
  ReceiverStatus,
} from "./receiver/contract.js";
import { ReceiverLead } from "./receiver/lead.js";
import { MailboxListener } from "./receiver/mailbox-listener.js";
import { ReceiverTabs } from "./receiver/tabs.js";
import type { ChannelMessage } from "./receiver/tabs.js";
import { TaskQueue } from "./receiver/task-queue.js";
import { WaitingSave } from "./receiver/waiting-save.js";

const defaultLocks = (): LockManager | undefined => {
  const { navigator } = globalThis as { navigator?: { locks?: LockManager } };
  return navigator?.locks;
};

class SaveReceiver implements Receiver {
  #lastReceipt: unknown;
  readonly #lead = new ReceiverLead();
  readonly #listener: MailboxListener;
  readonly #locks: () => LockManager | undefined;
  readonly #queue = new TaskQueue();
  readonly #tabs: Stateful<ReceiverTabs>;
  readonly #waiting: Stateful<WaitingSave>;

  constructor(options: ReceiverOptions) {
    this.#locks = options.locks ?? defaultLocks;
    this.#tabs = new ReceiverTabs(options);
    this.#waiting = new WaitingSave(this.#tabs);
    this.#listener = new MailboxListener(options, { queue: this.#queue, waiting: this.#waiting });
  }

  get status(): ReceiverStatus {
    return this.#tabs.status;
  }

  answer(id: string, value: SyncAnswer): Promise<void> {
    if (!this.#waiting.exists) {
      // Another tab holds the save this question is about.
      this.#tabs.post({ answer: value, id, type: "answer" });
      return Promise.resolve();
    }
    this.#waiting.answer(id, value);
    return this.#applyWaiting();
  }

  async applyLocalSave(file: File): Promise<LocalSaveResult> {
    let result: LocalSaveResult = "blocked";
    await this.#queue.enqueue(async () => {
      let save: ReadSave;
      try {
        save = await readSaveFile(file);
      } catch {
        result = "unreadable";
        syncDiagnostics.status("unreadable");
        return;
      }
      // Replace in arrival order, even when the writer skips this file by its receipt. That
      // skip must also retire any older pending save & question before a queued answer runs.
      this.#waiting.replace({
        request: { ...stampOf(save), wantsLane: (lane) => lane?.kind === "computer" },
        save,
      });
      result = (await this.#waiting.apply()) ?? "skipped";
    });
    return result;
  }

  refresh(): void {
    if (this.#waiting.exists) {
      void this.#applyWaiting();
    } else if (!this.#lead.leading) {
      // The leader holds the socket & the note this tab is showing.
      this.#tabs.post({ type: "refresh" });
    }
    this.#listener.reconnect();
  }

  start(): void {
    const locks = this.#locks();
    if (!locks || this.#lead.started) {
      return;
    }
    this.#tabs.open(({ data }) => {
      this.#handleMessage(data);
    });
    void this.#lead.start(locks, () => {
      this.update();
    });
  }

  stop(): void {
    this.#lead.stop();
    this.#listener.stop();
    this.#tabs.close();
    this.#tabs.show({ kind: "idle" });
  }

  tellsShown(): void {
    this.#tabs.post({ type: "tells-shown" });
  }

  update(): void {
    const { syncLane: lane, syncReceipt: receipt } = progressSyncing;
    const receiptCleared = this.#lastReceipt !== undefined && receipt === undefined;
    this.#lastReceipt = receipt;
    if (!this.#lead.leading) {
      return;
    }
    if (lane?.kind === "following") {
      this.#follow(lane.key, receiptCleared);
    } else {
      this.#stopFollowing(lane === undefined);
    }
  }

  /** Whether this tab's status is its own, rather than the leader's. */
  get #holdsStatus(): boolean {
    return this.#lead.leading || this.#waiting.exists;
  }

  #applyWaiting(): Promise<void> {
    return this.#queue.enqueue(async () => {
      await this.#waiting.apply();
    });
  }

  #follow(key: string, receiptCleared: boolean): void {
    if (progressSyncing.syncBlocked) {
      this.#listener.stop();
      this.#tabs.setStatus({ kind: "blocked" });
    } else if (this.#listener.key !== key) {
      this.#listener.listen(key);
    } else if (receiptCleared) {
      // A reset removed the receipt, so the latest save file applies again.
      this.refresh();
    }
  }

  #stopFollowing(laneEnded: boolean): void {
    if (this.#listener.key !== undefined) {
      this.#listener.stop();
    }
    // A computer's own question stays up until it's answered, or the lane ends.
    if (laneEnded) {
      this.#waiting.clear();
    }
    if (this.status.kind !== "idle") {
      this.#waiting.reportUnlessWaiting({ kind: "idle" });
    }
  }

  #handleMessage(message: ChannelMessage): void {
    switch (message.type) {
      case "status": {
        if (!this.#holdsStatus) {
          this.#tabs.show(message.status);
        }
        return;
      }
      case "tell":
      case "tells-shown": {
        this.#tabs.hear(message);
        return;
      }
      case "answer":
      case "hello":
      case "refresh": {
        this.#handleRequest(message);
      }
    }
  }

  /** Does what another tab asks, when this is the tab that can. */
  #handleRequest(message: Extract<ChannelMessage, { type: "answer" | "hello" | "refresh" }>): void {
    if (message.type === "answer") {
      if (this.#waiting.exists) {
        void this.answer(message.id, message.answer);
      }
    } else if (message.type === "hello") {
      if (this.#holdsStatus) {
        this.#tabs.post({ status: this.status, type: "status" });
      }
    } else if (this.#lead.leading) {
      this.refresh();
    }
  }
}

const createReceiver = (options: ReceiverOptions = {}): Receiver => new SaveReceiver(options);

export { createReceiver };
