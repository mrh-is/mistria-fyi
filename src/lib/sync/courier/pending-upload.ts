import type { MailboxId } from "../follow/keys.js";
import type { SavePayloadHeader } from "../follow/payload.js";
import type { SealedEnvelope } from "../follow/relay-client.js";

type SealedUpload = { readonly mailboxId: MailboxId; readonly token: string } & SealedEnvelope;

/** A save on its way to the relay. A retry resends these exact bytes under the same counter. */
interface PendingUpload {
  readonly conflicted: boolean;
  readonly hash: string;
  readonly header: SavePayloadHeader;
  readonly pruned: Uint8Array<ArrayBuffer>;
  readonly sealed?: SealedUpload | undefined;
  /** An attempt's answer was lost, so the mailbox may already hold this save. */
  readonly uncertain: boolean;
}

export type { PendingUpload, SealedUpload };
