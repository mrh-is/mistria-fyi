/**
 * Following a save file through one long-lived code: the follow link, the keys it derives, the
 * sealed envelope, & the relay's mailbox API. See `docs/sync.md` § The follow link, § Mailboxes, &
 * § Following.
 *
 * The link is `https://mistria.fyi/sync#<key>`; the key never reaches a server. HKDF-SHA-256 over
 * the key derives the mailbox ID, the only part the relay sees, & the AES-GCM sealing key. Version 1
 * pins that suite with no negotiation; a different suite means a new protocol version.
 *
 * Building & parsing the link each go through one function ({@link buildFollowLink} &
 * {@link parseFollowLink}), so a change to the link's form changes only them.
 */

import { FOLLOW_PROTOCOL_VERSION } from "#relay/wire";

import type { FollowKey, WriteToken } from "./follow/codes.js";
import { generateFollowKey, generateWriteToken, isFollowKey } from "./follow/codes.js";
import { EnvelopeError, openEnvelope } from "./follow/envelope.js";
import { deriveFollowKeys, mailboxIdFor } from "./follow/keys.js";
import type { FollowKeys, MailboxId } from "./follow/keys.js";
import type { SavePayload } from "./follow/payload.js";
import { decodeSavePayload } from "./follow/payload.js";
import type {
  CreateResult,
  ReadResult,
  RelayClient,
  RelayFailure,
  RelayRefusal,
} from "./follow/relay-client.js";

// ---------------------------------------------------------------------------------------------
// Sharing & opening

/** A code this device shares: its key & the write token only this device holds. */
interface SharedCode {
  key: FollowKey;
  token: WriteToken;
}

type ShareResult = { code: SharedCode; kind: "shared" } | RelayFailure | RelayRefusal;

/** How many fresh keys a share tries when a mailbox ID is already someone else's. */
const SHARE_ATTEMPTS = 3;

const createMailbox = async (
  relay: RelayClient,
  turnstile: () => Promise<string>,
  { key, token }: SharedCode,
): Promise<CreateResult> => {
  let challenge: string;
  try {
    challenge = await turnstile();
  } catch {
    return { kind: "unreachable" };
  }
  return relay.create(await mailboxIdFor(key), token, challenge);
};

/**
 * Makes a new code & creates its mailbox. The code exists only once that succeeds, so nobody can
 * hold a code whose mailbox someone else could claim. An ID already held under another token (or
 * retired) means a fresh key, silently, since nobody has seen this one yet.
 */
const shareNewCode = async (
  relay: RelayClient,
  turnstile: () => Promise<string>,
  attemptsLeft = SHARE_ATTEMPTS,
): Promise<ShareResult> => {
  if (attemptsLeft <= 0) {
    return { kind: "unreachable" };
  }
  const code: SharedCode = { key: generateFollowKey(), token: generateWriteToken() };
  const result = await createMailbox(relay, turnstile, code);
  if (result.kind === "created") {
    return { code, kind: "shared" };
  }
  if (result.kind === "conflict" || result.kind === "retired") {
    return shareNewCode(relay, turnstile, attemptsLeft - 1);
  }
  return result;
};

type OpenResult =
  | { counter: number; kind: "save"; mailboxId: MailboxId; payload: SavePayload }
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "retired" }
  | { kind: "unsupported-version"; version: number }
  | RelayFailure;

/**
 * Reads the latest save behind a key. Only reads: opening a link spends nothing & writes nothing,
 * here or on the relay. `invalid` covers a mailbox that never existed & an envelope that fails
 * authentication, tampered or replayed under another mailbox ID.
 */
const openFollowKey = async (relay: RelayClient, key: FollowKey): Promise<OpenResult> => {
  const keys = await deriveFollowKeys(key);
  const read = await relay.read(keys.mailboxId);
  switch (read.kind) {
    case "absent": {
      return { kind: "invalid" };
    }
    case "empty":
    case "paused":
    case "rate-limited":
    case "retired":
    case "unreachable": {
      return read;
    }
    case "envelope": {
      return openEnvelopeRead(keys, read);
    }
  }
};

/** Opens one envelope the relay served or pushed, under the keys of the mailbox it came from. */
const openEnvelopeRead = async (
  keys: FollowKeys,
  read: Extract<ReadResult, { kind: "envelope" }>,
): Promise<OpenResult> => {
  if (read.version !== FOLLOW_PROTOCOL_VERSION) {
    return { kind: "unsupported-version", version: read.version };
  }
  try {
    const plaintext = await openEnvelope(
      keys,
      { counter: read.counter, version: read.version },
      read.envelope,
    );
    return {
      counter: read.counter,
      kind: "save",
      mailboxId: keys.mailboxId,
      payload: decodeSavePayload(plaintext),
    };
  } catch (error) {
    if (error instanceof EnvelopeError) {
      return { kind: "invalid" };
    }
    throw error;
  }
};

/** A code waiting to be retired: only what the relay needs, never the key that reads it. */
interface PendingRetire {
  mailboxId: MailboxId;
  token: WriteToken;
}

/** What a code leaves behind once it stops: its mailbox & write token. */
const pendingRetireFor = async (code: {
  readonly key: string;
  readonly token: WriteToken;
}): Promise<PendingRetire> => {
  if (!isFollowKey(code.key)) {
    throw new Error("Malformed follow key");
  }
  return { mailboxId: await mailboxIdFor(code.key), token: code.token };
};

export { FOLLOW_PROTOCOL_VERSION } from "#relay/wire";
export { openEnvelopeRead, openFollowKey, pendingRetireFor, shareNewCode };
export type { OpenResult, PendingRetire, SharedCode, ShareResult };
