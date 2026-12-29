/**
 * HKDF-SHA-256 over the follow key derives the mailbox ID, the only part the relay sees, & the
 * AES-GCM sealing key. Version 1 pins that suite with no negotiation; a different suite means a new
 * protocol version.
 */

import type { FollowKey } from "./codes.js";
import { KEY_BYTES } from "./codes.js";
import { fromBase64url, toBase64url } from "./encoding.js";

const MAILBOX_ID_BYTES = 16;

/** AES-256. */
const SEAL_KEY_BYTES = 32;

const BITS_PER_BYTE = 8;

const MAILBOX_ID_INFO = "mistria-follow v1 id";

const SEAL_KEY_INFO = "mistria-follow v1 seal";

/** A mailbox ID: the derived 128 bits as 22 characters of base64url. */
type MailboxId = string;

/** What a follow key derives: the raw bytes, for the fixed-vector tests & the AES key import. */
interface FollowSecrets {
  readonly mailboxId: Uint8Array<ArrayBuffer>;
  readonly sealKey: Uint8Array<ArrayBuffer>;
}

/** What a follow key derives, ready to use. */
interface FollowKeys {
  readonly mailboxId: MailboxId;
  /** The mailbox ID's raw bytes, which the additional data authenticates. */
  readonly mailboxIdBytes: Uint8Array<ArrayBuffer>;
  readonly sealKey: CryptoKey;
}

const hkdf = async (
  key: Uint8Array<ArrayBuffer>,
  info: string,
  bytes: number,
): Promise<Uint8Array<ArrayBuffer>> => {
  const material = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      hash: "SHA-256",
      info: new TextEncoder().encode(info),
      name: "HKDF",
      salt: new Uint8Array(0),
    },
    material,
    bytes * BITS_PER_BYTE,
  );
  return new Uint8Array(bits);
};

/** HKDF-SHA-256 over the key, with an empty salt: the mailbox ID & the sealing key's bytes. */
const deriveFollowSecrets = async (key: FollowKey): Promise<FollowSecrets> => {
  const raw = fromBase64url(key, KEY_BYTES);
  if (raw === undefined) {
    throw new Error("Malformed follow key");
  }
  return {
    mailboxId: await hkdf(raw, MAILBOX_ID_INFO, MAILBOX_ID_BYTES),
    sealKey: await hkdf(raw, SEAL_KEY_INFO, SEAL_KEY_BYTES),
  };
};

const deriveFollowKeys = async (key: FollowKey): Promise<FollowKeys> => {
  const secrets = await deriveFollowSecrets(key);
  const sealKey = await crypto.subtle.importKey("raw", secrets.sealKey, "AES-GCM", false, [
    "decrypt",
    "encrypt",
  ]);
  return {
    mailboxId: toBase64url(secrets.mailboxId),
    mailboxIdBytes: secrets.mailboxId,
    sealKey,
  };
};

/** The mailbox ID alone, for a retire that holds only the key. */
const mailboxIdFor = async (key: FollowKey): Promise<MailboxId> => {
  const { mailboxId } = await deriveFollowSecrets(key);
  return toBase64url(mailboxId);
};

export {
  deriveFollowKeys,
  deriveFollowSecrets,
  MAILBOX_ID_BYTES,
  MAILBOX_ID_INFO,
  mailboxIdFor,
  SEAL_KEY_INFO,
};
export type { FollowKeys, FollowSecrets, MailboxId };
