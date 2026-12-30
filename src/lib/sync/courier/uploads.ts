import { progressSyncing } from "#lib/progress/index.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";

import type { ShareResult } from "../follow.js";
import { isFollowKey } from "../follow/codes.js";
import { mailboxIdFor } from "../follow/keys.js";
import type { MailboxId } from "../follow/keys.js";
import type { ReadResult, UploadResult } from "../follow/relay-client.js";
import type { CourierOptions, CourierStatus, SaveRead, UploadLogOutcome } from "./contract.js";
import { CourierRelay } from "./courier-relay.js";
import { readLedger, sharedCode, writeLedger } from "./ledger.js";
import type { PendingUpload, SealedUpload } from "./pending-upload.js";
import { playtimeOf, pruneSave } from "./prepare-save.js";
import type { CourierSession } from "./session.js";
import { UploadRetry } from "./upload-retry.js";
import { UploadSealer } from "./upload-sealer.js";

/** The answers that won't change on their own: what the player sees, & what the sync log records. */
const REFUSALS = {
  refused: { outcome: "upload-refused", upload: "refused" },
  // Only a new save can help, so “Try again” reads the file once more.
  "too-large": { outcome: "upload-too-large", upload: "unreachable" },
  "unsupported-version": { outcome: "upload-update-needed", upload: "update" },
} as const satisfies Record<string, { outcome: UploadLogOutcome; upload: CourierStatus["upload"] }>;

/** Prunes, seals, & sends each save to the shared code's mailbox, & retries until it lands. */
class SaveUploads {
  #codeKey: string | undefined;
  #pending: Mutable<PendingUpload> | undefined;
  /** A look at the mailbox couldn't finish, so the retry looks again. */
  #recheck = false;
  readonly #checkSave: () => Promise<void>;
  readonly #relay: CourierRelay;
  readonly #retry: UploadRetry;
  readonly #session: Stateful<CourierSession>;
  readonly #sealer = new UploadSealer();

  /** `checkSave` reads the save file again, & looks in the mailbox. */
  constructor(
    session: Stateful<CourierSession>,
    options: CourierOptions,
    checkSave: () => Promise<void>,
  ) {
    this.#session = session;
    this.#relay = new CourierRelay(session, options);
    this.#checkSave = checkSave;
    this.#retry = new UploadRetry(session, options.firstRetryMs, () => this.retryWaiting());
  }

  /** Whether a save, or a look at the mailbox, is still waiting on the relay. */
  get waiting(): boolean {
    return this.#pending !== undefined || this.#recheck;
  }

  /** Leading began: uploads go under the code shared now. */
  begin(): void {
    this.#codeKey = sharedCode()?.key;
  }

  /** Leading ended: nothing is sent or retried. */
  end(): void {
    this.#retry.clear();
    this.#pending = undefined;
    this.#recheck = false;
  }

  /** The next retry comes at the shortest wait again, unless one is asked for first. */
  resetRetry(): void {
    this.#retry.reset();
  }

  /**
   * Notices a new code, & drops whatever the old one was sending. Returns whether the code changed.
   */
  adoptCode(): boolean {
    const key = sharedCode()?.key;
    if (key === this.#codeKey) {
      return false;
    }
    this.#codeKey = key;
    this.#pending = undefined;
    this.#retry.clear();
    return true;
  }

  async retryWaiting(): Promise<void> {
    if (this.#pending) {
      await this.#send(this.#pending);
    } else if (this.#recheck) {
      this.#recheck = false;
      await this.#checkSave();
    }
  }

  /**
   * Uploads this save if it's new to the mailbox, which `look` checks. Resolves `false` only when
   * the save can't be pruned.
   */
  async upload(read: SaveRead, look: boolean): Promise<boolean> {
    const code = sharedCode();
    if (!code || !isFollowKey(code.key)) {
      return true;
    }
    const isCurrent = this.#session.checkpoint();
    const stillCurrent = (): boolean =>
      this.#session.leading && isCurrent() && sharedCode()?.key === code.key;
    const mailboxId = await mailboxIdFor(code.key);
    if (!stillCurrent() || !(await this.#needsUpload(read.hash, mailboxId, look))) {
      return true;
    }
    return this.#prepareAndSend(read, stillCurrent);
  }

  /** Whether the mailbox needs a new upload of this save. One already on its way is sent again. */
  async #needsUpload(hash: string, mailboxId: MailboxId, look: boolean): Promise<boolean> {
    const ledger = readLedger();
    if (ledger.hash === hash && ledger.mailboxId === mailboxId) {
      const uncertain = this.#dropOvertaken();
      // Only a start or a shown code looks further: an envelope can expire with nothing changing.
      return uncertain || (look && (await this.#mailboxWantsSave(mailboxId)));
    }
    const pending = this.#pending;
    if (pending?.hash === hash && pending.sealed?.mailboxId === mailboxId) {
      // Already on its way; a newer read mustn't spend a new counter on the same save.
      await this.#send(pending);
      return false;
    }
    return true;
  }

  /**
   * The file went back to the last upload, so a newer save still retrying is out of date. Returns
   * whether an answer to that one was lost: the mailbox may hold it, so this save must go up again.
   */
  #dropOvertaken(): boolean {
    const { upload } = this.#session.status;
    const uncertain = this.#pending?.uncertain === true;
    if (this.#pending) {
      this.#pending = undefined;
      this.#retry.reset();
      this.#session.setStatus({ upload: "idle" });
    } else if (upload === "refused" || upload === "update") {
      // The mailbox holds this save, so the upload the relay turned down no longer matters.
      this.#recheck = false;
      this.#session.setStatus({ upload: "idle" });
    }
    return uncertain;
  }

  async #mailboxWantsSave(mailboxId: MailboxId): Promise<boolean> {
    const isCurrent = this.#session.checkpoint();
    const answer = await this.#relay.read(mailboxId);
    return isCurrent() && this.#wantsSaveAfter(answer);
  }

  #wantsSaveAfter(answer: ReadResult): boolean {
    switch (answer.kind) {
      case "envelope": {
        this.#session.setStatus({ upload: "idle" });
        return false;
      }
      case "paused":
      case "rate-limited":
      case "unreachable": {
        this.#recheck = true;
        this.#retry.waitOut(answer);
        return false;
      }
      // An upload to a retired mailbox finds that out & makes the new code.
      case "absent":
      case "empty":
      case "retired": {
        return true;
      }
    }
  }

  async #prepareAndSend(read: SaveRead, stillCurrent: () => boolean): Promise<boolean> {
    if (!stillCurrent()) {
      return true;
    }
    const pruned = await pruneSave(read.file);
    if (!pruned) {
      return false;
    }
    if (stillCurrent()) {
      await this.#sendPruned(read, pruned, stillCurrent);
    }
    return true;
  }

  async #sendPruned(
    { file, hash }: SaveRead,
    pruned: Uint8Array<ArrayBuffer>,
    stillCurrent: () => boolean,
  ): Promise<void> {
    const playtime = await playtimeOf(file);
    if (!stillCurrent()) {
      return;
    }
    const header = {
      fileName: file.name,
      modified: file.lastModified,
      ...(playtime === undefined ? {} : { playtime }),
    };
    this.#pending = { conflicted: false, hash, header, pruned, uncertain: false };
    await this.#send(this.#pending);
  }

  async #send(upload: Mutable<PendingUpload>): Promise<void> {
    const isCurrent = this.#session.checkpoint();
    const owns = (): boolean => this.#session.leading && isCurrent() && this.#pending === upload;
    if (!owns()) {
      return;
    }
    const sealed = upload.sealed ?? (await this.#sealer.seal(upload, owns));
    if (!sealed || !owns()) {
      return;
    }
    upload.sealed = sealed;
    await this.#sendSealed(upload, sealed, owns);
  }

  async #sendSealed(
    upload: Mutable<PendingUpload>,
    sealed: SealedUpload,
    owns: () => boolean,
  ): Promise<void> {
    // Until the answer is known, the mailbox may stop holding the last confirmed save. Clear the
    // optional confirmation before sending so a crash or reload can't reuse that shortcut.
    const { hash, mailboxId, ...unconfirmed } = readLedger();
    writeLedger(unconfirmed);
    const result = await this.#relay.upload(sealed);
    if (!owns()) {
      return;
    }
    if (result.kind === "unreachable") {
      upload.uncertain = true;
    } else if (result.kind !== "stored" && readLedger().counter === sealed.counter) {
      // A definite rejection changed nothing. Keep the previous confirmation, unless another
      // courier has reserved a newer counter while this request was away.
      writeLedger({ ...readLedger(), hash, mailboxId });
    }
    await this.#settle(upload, sealed, result);
  }

  async #settle(
    upload: Mutable<PendingUpload>,
    sealed: SealedUpload,
    result: UploadResult,
  ): Promise<void> {
    switch (result.kind) {
      case "stored": {
        this.#noteStored(upload, sealed);
        return;
      }
      case "conflict": {
        await this.#recoverCounter(upload, sealed);
        return;
      }
      case "retired": {
        await this.#renewAndResend(upload);
        return;
      }
      case "paused":
      case "rate-limited":
      case "unreachable": {
        this.#retry.waitOut(result);
        return;
      }
      case "refused":
      case "too-large":
      case "unsupported-version": {
        this.#giveUp(result.kind);
      }
    }
  }

  #noteStored({ hash }: PendingUpload, { counter, mailboxId }: SealedUpload): void {
    const ledger = readLedger();
    writeLedger({ ...ledger, counter: Math.max(ledger.counter, counter), hash, mailboxId });
    this.#pending = undefined;
    this.#retry.reset();
    this.#session.setStatus({ upload: "idle" });
    this.#session.log("uploaded");
  }

  /** The relay's answer won't change on its own, so only a new save or “Try again” sends again. */
  #giveUp(kind: keyof typeof REFUSALS): void {
    const { outcome, upload } = REFUSALS[kind];
    this.#pending = undefined;
    this.#recheck = true;
    this.#retry.abandon();
    this.#session.setStatus({ upload });
    this.#session.log(outcome);
  }

  async #recoverCounter(upload: Mutable<PendingUpload>, sealed: SealedUpload): Promise<void> {
    if (upload.conflicted) {
      this.#retry.waitOut({ kind: "unreachable" });
      return;
    }
    upload.conflicted = true;
    this.#sealer.skipPast(sealed.counter);
    upload.sealed = undefined;
    await this.#send(upload);
  }

  async #renewAndResend(upload: Mutable<PendingUpload>): Promise<void> {
    // Only a store that can be written can hold a new code, so trying would just burn mailboxes.
    if (progressSyncing.syncLane?.kind !== "computer" || progressSyncing.syncBlocked) {
      this.#retry.waitOut({ kind: "unreachable" });
      return;
    }
    const isCurrent = this.#session.checkpoint();
    const renewed = await this.#relay.renew();
    if (isCurrent() && this.#pending === upload) {
      await this.#resendUnder(renewed, upload);
    }
  }

  async #resendUnder(renewed: ShareResult, upload: Mutable<PendingUpload>): Promise<void> {
    if (renewed.kind === "refused") {
      this.#giveUp("refused");
      return;
    }
    if (renewed.kind !== "shared") {
      this.#retry.waitOut(renewed);
      return;
    }
    this.#codeKey = renewed.code.key;
    upload.sealed = undefined;
    await this.#send(upload);
  }
}

export { SaveUploads };
