/**
 * The relay's wire contract, which `relay/worker.ts` & `src/lib/sync/follow/` both import. See
 * `relay/README.md` § Wire contract.
 *
 * The relay & the app deploy separately, so sharing this source can't stop a running pair from
 * disagreeing. A mismatch still has to reach the player as “update”, through `unsupported-version`.
 *
 * Nothing here may import from either side: this file is bundled into both.
 */

/** The protocol version every envelope authenticates, sent as {@link SYNC_VERSION_HEADER}. */
const FOLLOW_PROTOCOL_VERSION = 1;

const SYNC_COUNTER_HEADER = "X-Sync-Counter";
const SYNC_VERSION_HEADER = "X-Sync-Version";

const ENVELOPE_CONTENT_TYPE = "application/octet-stream";

const MAILBOXES_PATH = "/v1/mailboxes";
const ENVELOPE_SUFFIX = "/envelope";

/** Captures the mailbox ID, then the envelope suffix when the path has one. */
const MAILBOX_ROUTE = /^\/v1\/mailboxes\/(?<id>[A-Za-z0-9_-]{22})(?<suffix>\/envelope)?$/u;

/** Whether a {@link MAILBOX_ROUTE} match named the envelope. */
const isEnvelopeSuffix = (suffix: string | undefined): boolean => suffix === ENVELOPE_SUFFIX;

const mailboxPath = (mailboxId: string): string => `${MAILBOXES_PATH}/${mailboxId}`;

const envelopePath = (mailboxId: string): string => `${mailboxPath(mailboxId)}${ENVELOPE_SUFFIX}`;

/** Every `state` a relay response or push can carry. */
type RelayState =
  | "bad-request"
  | "conflict"
  | "counter-conflict"
  | "empty"
  | "envelope"
  | "forbidden"
  | "live"
  | "method-not-allowed"
  | "not-found"
  | "paused"
  | "rate-limited"
  | "retired"
  | "stale-counter"
  | "stored"
  | "too-large"
  | "unauthorized"
  | "unavailable"
  | "unsupported-version";

/** What the relay pushes over a mailbox's socket, with the envelope in standard base64. */
type MailboxPushMessage =
  | {
      readonly counter: number;
      readonly envelope: string;
      readonly state: "envelope";
      readonly version: number;
    }
  | { readonly state: "empty" }
  | { readonly state: "retired" };

export {
  ENVELOPE_CONTENT_TYPE,
  envelopePath,
  FOLLOW_PROTOCOL_VERSION,
  isEnvelopeSuffix,
  MAILBOX_ROUTE,
  mailboxPath,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
};
export type { MailboxPushMessage, RelayState };
