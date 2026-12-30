import type { SyncAnswer } from "#lib/engine/sync-apply/contract.js";

import type { MailboxSubscriber } from "../follow/mailbox-socket.js";
import type { ReadResult } from "../follow/relay-client.js";
import type { SyncApplyOutcome, SyncApplyQuestion } from "../lane-state.js";

/** What the device's sync is up to, in the terms its status button & notices need. */
type ReceiverStatus =
  | { readonly kind: "asking"; readonly questions: readonly SyncApplyQuestion[] }
  | {
      readonly kind:
        | "blocked"
        | "idle"
        | "paused"
        | "retired"
        | "switch-failed"
        | "unreachable"
        | "unreadable"
        | "up-to-date"
        | "update-computer"
        | "update-here"
        | "waiting"
        | "write-failed";
    };

/** What an applied save leaves to tell the player. */
interface SyncTell {
  readonly applied: boolean;
  readonly kept: boolean;
  /** Set on a farm switch: the outgoing farm's name, missing when it had none. */
  readonly switchedFrom?: { readonly farmName: null | string | undefined };
}

type LocalSaveResult = "unreadable" | SyncApplyOutcome["kind"];

interface ReceiverOptions {
  readonly channel?: () => BroadcastChannel | undefined;
  readonly locks?: () => LockManager | undefined;
  /** Called on any change to {@link Receiver.status}. */
  readonly onstatus?: (status: ReceiverStatus) => void;
  /** Called once for each applied save with something to tell, in every open tab. */
  readonly ontell?: (tell: SyncTell) => void;
  /** Called when another tab has shown the tells, so this one needn't. */
  readonly ontellsshown?: () => void;
  /** Reads the mailbox once. */
  readonly read?: (mailboxId: string) => Promise<ReadResult>;
  readonly subscribe?: (mailboxId: string, subscriber: MailboxSubscriber) => () => void;
}

interface Receiver {
  /** Answers a question, applying the save once none is left. */
  readonly answer: (id: string, answer: SyncAnswer) => Promise<void>;
  /**
   * Applies the computer's own save through the same path as a follower's. It never throws, so a
   * failed apply can't hold the courier's upload back.
   */
  readonly applyLocalSave: (file: File) => Promise<LocalSaveResult>;
  /** Reads the mailbox again now, for “Try again” & a page coming back into view. */
  readonly refresh: () => void;
  /** Starts queueing for the lock. Without Web Locks it never leads, so it never applies. */
  readonly start: () => void;
  readonly status: ReceiverStatus;
  /** Lets go of the lock, the socket, & any save waiting on a question. */
  readonly stop: () => void;
  /** Tells other tabs the tells held so far have reached the player. */
  readonly tellsShown: () => void;
  /** Tells the receiver the lane, the store's state, or the receipt may have changed. */
  readonly update: () => void;
}

export type { LocalSaveResult, Receiver, ReceiverOptions, ReceiverStatus, SyncTell };
