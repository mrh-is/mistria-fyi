import type { SyncLogEvent } from "#lib/feedback/sync-log-schema.js";
import type { UpdateHolds } from "#lib/pwa/update-holds.js";

import type { ShareResult } from "../follow.js";
import type { RelayClient } from "../follow/relay-client.js";
import type { LocalSaveResult } from "../receiver/contract.js";
import type { SaveFileHandle, SaveHandleStore, SaveSource } from "../save-source.js";

/** What the sync log records about an upload: the relay's answer, & nothing it was sent. */
type UploadLogOutcome = Extract<
  SyncLogEvent["outcome"],
  | "code-renewed"
  | "upload-paused"
  | "upload-rate-limited"
  | "upload-refused"
  | "upload-too-large"
  | "upload-unreachable"
  | "upload-update-needed"
  | "uploaded"
>;

/** What needs the player. Only one thing at a time does. */
type CourierTrouble = "moved" | "other-window" | "reallow" | "unreadable";

interface CourierStatus {
  /** Sharing's old code had expired, so the courier made a new one (`sync_link_expired`). */
  readonly codeRenewed: boolean;
  /** The save file it last read. */
  readonly fileName: string | undefined;
  /**
   * `watched` is a held handle; `file` only lasts this visit; `none` waits for a save file; & `unknown`
   * hasn't looked yet, or another window has it.
   */
  readonly source: "file" | "none" | "unknown" | "watched";
  readonly trouble: CourierTrouble | undefined;
  /** `refused` & `update` are answers no retry can change, unlike `paused` & `unreachable`. */
  readonly upload: "idle" | "paused" | "refused" | "unreachable" | "update";
}

const IDLE_COURIER: CourierStatus = {
  codeRenewed: false,
  fileName: undefined,
  source: "unknown",
  trouble: undefined,
  upload: "idle",
};

/** The parts of `FileSystemObserver`, which TypeScript's DOM library doesn't have yet, that it uses. */
interface SaveObserver {
  readonly disconnect: () => void;
  readonly observe: (handle: Readonly<SaveFileHandle>) => Promise<void>;
}

type SaveObserverConstructor = new (
  callback: (records: readonly { readonly type: string }[]) => void,
) => SaveObserver;

interface CourierOptions {
  /** Applies a save to this device's own tracker. It must not throw. */
  readonly applyLocal: (file: File) => Promise<LocalSaveResult>;
  readonly coalesceMs?: number;
  readonly firstRetryMs?: number;
  readonly handles?: SaveHandleStore;
  readonly holds?: Pick<UpdateHolds, "hold">;
  readonly locks?: () => LockManager | undefined;
  /** Records an upload's result in the sync log. */
  readonly log?: (outcome: UploadLogOutcome) => void;
  readonly observer?: () => SaveObserverConstructor | undefined;
  readonly onstatus?: (status: CourierStatus) => void;
  readonly pollMs?: number;
  readonly relay?: () => RelayClient;
  /** Makes a new code once the old one turns out to be retired. */
  readonly renewCode?: () => Promise<ShareResult>;
  readonly taskTimeoutMs?: number;
}

interface Courier {
  /** Reads the current save now, for showing a code: uploads it if it changed or the mailbox is empty. */
  readonly check: () => Promise<void>;
  /** Asks the browser for read access again. Must run inside the player's click. */
  readonly reallow: () => Promise<void>;
  /** Tries whatever's waiting again now, unless only the player can decide to, for coming back. */
  readonly resume: () => void;
  /** Tries whatever's waiting again now, for “Try again”. */
  readonly retry: () => void;
  /** Starts acting on the lane, which {@link Courier.update} keeps it told about. */
  readonly start: () => void;
  readonly status: CourierStatus;
  /** Lets go of the lock, the observer, & every timer. */
  readonly stop: () => void;
  /**
   * Takes a dropped, pasted, or chosen save file as the one to follow, leading from this window even
   * if another one was. Resolves once it's been read, applied, & uploaded (or queued to retry).
   */
  readonly take: (source: SaveSource) => Promise<void>;
  /** Tells the courier the lane, its code, or the receipt may have changed. */
  readonly update: () => void;
}

/** A save file's bytes, pinned, so what's applied & what's uploaded can't differ. */
interface SaveRead {
  readonly file: File;
  readonly hash: string;
}

export { IDLE_COURIER };
export type {
  Courier,
  CourierOptions,
  CourierStatus,
  CourierTrouble,
  SaveObserver,
  SaveObserverConstructor,
  SaveRead,
  UploadLogOutcome,
};
