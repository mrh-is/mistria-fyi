import type { MailboxId } from "../follow/keys.js";
import type { SavePayloadHeader } from "../follow/payload.js";
import type { SealedEnvelope } from "../follow/relay-client.js";

type SealedUpload = { mailboxId: MailboxId; token: string } & SealedEnvelope;

/** A save on its way to the relay. A retry resends these exact bytes under the same counter. */
interface PendingUpload {
  conflicted: boolean;
  hash: string;
  header: SavePayloadHeader;
  pruned: Uint8Array<ArrayBuffer>;
  sealed?: SealedUpload | undefined;
  /** An attempt's answer was lost, so the mailbox may already hold this save. */
  uncertain: boolean;
}

export type { PendingUpload, SealedUpload };
