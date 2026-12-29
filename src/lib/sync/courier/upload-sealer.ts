import { FOLLOW_PROTOCOL_VERSION } from "../follow.js";
import { isFollowKey } from "../follow/codes.js";
import { sealEnvelope } from "../follow/envelope.js";
import { deriveFollowKeys } from "../follow/keys.js";
import { encodeSavePayload } from "../follow/payload.js";
import { readLedger, sharedCode, writeLedger } from "./ledger.js";
import type { PendingUpload, SealedUpload } from "./pending-upload.js";

/** Seals saves under the shared code, each with a counter no other upload has used. */
class UploadSealer {
  #highestCounter = 0;

  /** Seals the save under a new counter, unless the code or the save changes meanwhile. */
  async seal(upload: PendingUpload, owns: () => boolean): Promise<SealedUpload | undefined> {
    const code = sharedCode();
    if (!code || !isFollowKey(code.key)) {
      return undefined;
    }
    const stillWanted = (): boolean => owns() && sharedCode()?.key === code.key;
    const keys = await deriveFollowKeys(code.key);
    if (!stillWanted()) {
      return undefined;
    }
    const context = { counter: this.#nextCounter(), version: FOLLOW_PROTOCOL_VERSION };
    const envelope = await sealEnvelope(
      keys,
      context,
      encodeSavePayload({ header: upload.header, save: upload.pruned }),
    );
    return stillWanted()
      ? { ...context, envelope, mailboxId: keys.mailboxId, token: code.token }
      : undefined;
  }

  /**
   * The mailbox is ahead of this device's counter, so stored data was lost. The clock's reading is
   * above any counter a mailbox could have reached by counting, even when its envelope has expired.
   */
  skipPast(counter: number): void {
    this.#highestCounter = Math.max(this.#highestCounter, counter, Date.now());
  }

  /** Reserves the next counter before it's used, so a crash can't send one twice with new bytes. */
  #nextCounter(): number {
    const ledger = readLedger();
    this.#highestCounter = Math.max(this.#highestCounter, ledger.counter) + 1;
    writeLedger({ ...ledger, counter: this.#highestCounter });
    return this.#highestCounter;
  }
}

export { UploadSealer };
