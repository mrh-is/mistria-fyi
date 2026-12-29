import { receiptCovers } from "#lib/engine/sync-apply.js";
import { progressSyncing } from "#lib/progress/index.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { FOLLOW_PROTOCOL_VERSION, openEnvelopeRead } from "../follow.js";
import { isFollowKey } from "../follow/codes.js";
import { deriveFollowKeys } from "../follow/keys.js";
import type { FollowKeys } from "../follow/keys.js";
import { subscribeToMailbox } from "../follow/mailbox-socket.js";
import type { ReadResult } from "../follow/relay-client.js";
import { readSavePayload, stampOf } from "../read-save.js";
import type { ReadSave } from "../read-save.js";
import { relayClient } from "../sharing/relay.js";
import type { ReceiverOptions } from "./contract.js";
import type { TaskQueue } from "./task-queue.js";
import type { WaitingSave } from "./waiting-save.js";

const FIRST_RETRY_MS = 5000;

const MAX_RETRY_MS = 300_000;

/** What a read with no save in it means for the status. */
const EMPTY_READS = {
  empty: "waiting",
  paused: "paused",
  "rate-limited": "unreachable",
  unreachable: "unreachable",
} as const;

type Envelope = Extract<ReadResult, { kind: "envelope" }>;

/** Listens to the followed mailbox, & hands each new save in it to the waiting save. */
class MailboxListener {
  #closeSocket: (() => void) | undefined;
  /** Bumped by a change of lane or code, which makes everything in flight stale. */
  #generation = 0;
  #key: string | undefined;
  /** Only set while this tab leads & follows. */
  #keys: FollowKeys | undefined;
  #retired = false;
  #retryDelay = FIRST_RETRY_MS;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** An envelope that couldn't be read isn't read again until the page reloads with a new build. */
  #unreadable: string | undefined;
  readonly #queue: Stateful<TaskQueue>;
  readonly #readMailbox: (mailboxId: string) => Promise<ReadResult>;
  readonly #subscribe: typeof subscribeToMailbox;
  readonly #waiting: Stateful<WaitingSave>;

  constructor(
    {
      read = (mailboxId) => relayClient().read(mailboxId),
      subscribe = subscribeToMailbox,
    }: ReceiverOptions,
    { queue, waiting }: Readonly<{ queue: Stateful<TaskQueue>; waiting: Stateful<WaitingSave> }>,
  ) {
    this.#readMailbox = read;
    this.#subscribe = subscribe;
    this.#queue = queue;
    this.#waiting = waiting;
  }

  /** The key being listened to. */
  get key(): string | undefined {
    return this.#key;
  }

  listen(key: string): void {
    this.stop();
    this.#key = key;
    this.#retired = false;
    this.#unreadable = undefined;
    this.#retryDelay = FIRST_RETRY_MS;
    const isCurrent = this.#checkpoint();
    void this.#queue.enqueue(async () => {
      if (!isFollowKey(key)) {
        return;
      }
      const keys = await deriveFollowKeys(key);
      if (isCurrent()) {
        this.#keys = keys;
        this.#connect();
      }
    });
  }

  /** Stops listening, & drops the save that was waiting. */
  stop(): void {
    this.#generation++;
    this.#key = undefined;
    this.#keys = undefined;
    this.#waiting.clear();
    this.#disconnect();
  }

  /** Reads the mailbox again now, over a new socket. */
  reconnect(): void {
    if (this.#keys) {
      this.#retryDelay = FIRST_RETRY_MS;
      this.#disconnect();
      this.#connect();
    }
  }

  #checkpoint(): () => boolean {
    const current = this.#generation;
    return () => current === this.#generation;
  }

  #clearRetry(): void {
    clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
  }

  #disconnect(): void {
    this.#clearRetry();
    this.#closeSocket?.();
    this.#closeSocket = undefined;
  }

  #scheduleRetry(): void {
    this.#clearRetry();
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.#connect();
    }, this.#retryDelay);
    this.#retryDelay = Math.min(this.#retryDelay * 2, MAX_RETRY_MS);
  }

  #connect(): void {
    if (!this.#keys || this.#closeSocket) {
      return;
    }
    const isCurrent = this.#checkpoint();
    const { mailboxId } = this.#keys;
    void this.#queue.enqueue(async () => {
      if (isCurrent()) {
        await this.#handleRead(await this.#read(mailboxId), isCurrent);
      }
    });
    if (!this.#retired) {
      this.#openSocket(mailboxId, isCurrent);
    }
  }

  #openSocket(mailboxId: string, isCurrent: () => boolean): void {
    this.#closeSocket = this.#subscribe(mailboxId, {
      onclose: () => {
        if (!isCurrent()) {
          return;
        }
        this.#closeSocket = undefined;
        if (!this.#retired) {
          this.#scheduleRetry();
        }
      },
      onpush: (push) => {
        if (!isCurrent()) {
          return;
        }
        this.#retryDelay = FIRST_RETRY_MS;
        void this.#queue.enqueue(() => this.#handleRead(push, isCurrent));
      },
    });
  }

  async #read(mailboxId: string): Promise<ReadResult> {
    try {
      return await this.#readMailbox(mailboxId);
    } catch {
      return { kind: "unreachable" };
    }
  }

  async #handleRead(result: ReadResult, isCurrent: () => boolean): Promise<void> {
    if (!isCurrent()) {
      return;
    }
    switch (result.kind) {
      case "empty":
      case "paused":
      case "rate-limited":
      case "unreachable": {
        this.#waiting.reportUnlessWaiting({ kind: EMPTY_READS[result.kind] });
        return;
      }
      // A mailbox that's gone is as good as retired: only a new code can bring this device back.
      case "absent":
      case "retired": {
        this.#noteRetired();
        return;
      }
      case "envelope": {
        await this.#handleEnvelope(result, isCurrent);
      }
    }
  }

  #noteRetired(): void {
    this.#retired = true;
    this.#disconnect();
    // Nobody will write here again, but a question about its last save still stands.
    this.#waiting.reportTrouble({ kind: "retired" });
  }

  async #handleEnvelope(envelope: Envelope, isCurrent: () => boolean): Promise<void> {
    const { counter, version } = envelope;
    if (version !== FOLLOW_PROTOCOL_VERSION) {
      this.#waiting.reportTrouble({
        kind: version < FOLLOW_PROTOCOL_VERSION ? "update-computer" : "update-here",
      });
      return;
    }
    const keys = this.#keys;
    if (!keys || this.#isSettled(keys.mailboxId, counter)) {
      return;
    }
    const save = await this.#openSave(keys, envelope, isCurrent);
    if (save && isCurrent()) {
      await this.#apply(save, { counter, mailboxId: keys.mailboxId });
    }
  }

  /** Whether an envelope needs no reading, because of its receipt, a question, or a failed read. */
  #isSettled(mailboxId: string, counter: number): boolean {
    if (receiptCovers(progressSyncing.syncReceipt, { counter, hash: "", mailboxId })) {
      this.#waiting.reportUnlessWaiting({ kind: "up-to-date" });
      return true;
    }
    // The save a question is about, read again by the socket's first message, or an older one.
    const { receipt } = this.#waiting;
    if (receipt?.mailboxId === mailboxId && (receipt.counter ?? 0) >= counter) {
      return true;
    }
    if (this.#unreadable === `${mailboxId}:${counter}`) {
      this.#waiting.reportTrouble({ kind: "unreadable" });
      return true;
    }
    return false;
  }

  /** Opens an envelope & reads its save, or says it couldn't. */
  async #openSave(
    keys: FollowKeys,
    envelope: Envelope,
    isCurrent: () => boolean,
  ): Promise<ReadSave | undefined> {
    const opened = await openEnvelopeRead(keys, envelope);
    if (!isCurrent()) {
      return undefined;
    }
    if (opened.kind === "save") {
      try {
        return await readSavePayload(opened.payload);
      } catch {
        // Nothing this build can read is in there, as with an envelope that didn't open.
      }
    }
    this.#unreadable = `${keys.mailboxId}:${envelope.counter}`;
    if (isCurrent()) {
      this.#waiting.reportTrouble({ kind: "unreadable" });
    }
    return undefined;
  }

  async #apply(
    save: ReadSave,
    from: Readonly<{ counter: number; mailboxId: string }>,
  ): Promise<void> {
    const followed = this.#key;
    this.#waiting.forgetTrouble();
    this.#waiting.replace({
      request: {
        ...stampOf(save, from),
        wantsLane: (lane) => lane?.kind === "following" && lane.key === followed,
      },
      save,
    });
    await this.#waiting.apply();
  }
}

export { MailboxListener };
