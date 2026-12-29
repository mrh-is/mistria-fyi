import type { SyncAnswer } from "#lib/engine/sync-apply/contract.js";

import type { MailboxSubscriber } from "../follow/mailbox-socket.js";
import type { ReadResult } from "../follow/relay-client.js";
import type { SyncApplyOutcome, SyncApplyQuestion } from "../lane-state.js";

/** What the device's sync is up to, in the terms its status button & notices need. */
type ReceiverStatus =
  | { kind: "asking"; questions: SyncApplyQuestion[] }
  | {
      kind:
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
  applied: boolean;
  kept: boolean;
  /** Set on a farm switch: the outgoing farm's name, missing when it had none. */
  switchedFrom?: { farmName: null | string | undefined };
}

type LocalSaveResult = "unreadable" | SyncApplyOutcome["kind"];

interface ReceiverOptions {
  channel?: () => BroadcastChannel | undefined;
  locks?: () => LockManager | undefined;
  /** Called on any change to {@link Receiver.status}. */
  onstatus?: (status: ReceiverStatus) => void;
  /** Called once for each applied save with something to tell, in every open tab. */
  ontell?: (tell: SyncTell) => void;
  /** Called when another tab has shown the tells, so this one needn't. */
  ontellsshown?: () => void;
  /** Reads the mailbox once. */
  read?: (mailboxId: string) => Promise<ReadResult>;
  subscribe?: (mailboxId: string, subscriber: MailboxSubscriber) => () => void;
}

interface Receiver {
  /** Answers a question, applying the save once none is left. */
  answer: (id: string, answer: SyncAnswer) => Promise<void>;
  /**
   * Applies the computer's own save through the same path as a follower's. It never throws, so a
   * failed apply can't hold the courier's upload back.
   */
  applyLocalSave: (file: File) => Promise<LocalSaveResult>;
  /** Reads the mailbox again now, for “Try again” & a page coming back into view. */
  refresh: () => void;
  /** Starts queueing for the lock. Without Web Locks it never leads, so it never applies. */
  start: () => void;
  readonly status: ReceiverStatus;
  /** Lets go of the lock, the socket, & any save waiting on a question. */
  stop: () => void;
  /** Tells other tabs the tells held so far have reached the player. */
  tellsShown: () => void;
  /** Tells the receiver the lane, the store's state, or the receipt may have changed. */
  update: () => void;
}

export type { LocalSaveResult, Receiver, ReceiverOptions, ReceiverStatus, SyncTell };
