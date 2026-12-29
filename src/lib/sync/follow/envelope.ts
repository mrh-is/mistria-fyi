import { randomBytes } from "./encoding.js";
import { MAILBOX_ID_BYTES } from "./keys.js";
import type { FollowKeys } from "./keys.js";

const NONCE_BYTES = 12;

const TAG_BYTES = 16;

const U64_BYTES = 8;

const MAX_U16 = 0xff_ff;

// ---------------------------------------------------------------------------------------------
// The envelope

/** What each envelope authenticates beside its ciphertext. */
interface EnvelopeContext {
  counter: number;
  version: number;
}

const assertEnvelopeContext = (counter: number, version: number): void => {
  if (!isCounter(counter)) {
    throw new Error("Invalid envelope counter");
  }
  if (!Number.isInteger(version) || version < 0 || version > MAX_U16) {
    throw new Error("Invalid envelope version");
  }
};

/** Whether `value` can count a mailbox's uploads, which start at one. */
const isCounter = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/**
 * The additional data: the protocol version (u16), the mailbox ID's 16 bytes, & the counter (u64),
 * big-endian. An envelope sealed for one mailbox, version, or counter won't open as another.
 */
const envelopeAdditionalData = (
  mailboxIdBytes: Uint8Array<ArrayBuffer>,
  { counter, version }: EnvelopeContext,
): Uint8Array<ArrayBuffer> => {
  assertEnvelopeContext(counter, version);
  if (mailboxIdBytes.length !== MAILBOX_ID_BYTES) {
    throw new Error("Invalid mailbox ID");
  }
  const data = new Uint8Array(2 + MAILBOX_ID_BYTES + U64_BYTES);
  const view = new DataView(data.buffer);
  view.setUint16(0, version);
  data.set(mailboxIdBytes, 2);
  view.setBigUint64(2 + MAILBOX_ID_BYTES, BigInt(counter));
  return data;
};

/** Seals `plaintext`: a random 96-bit nonce, then the AES-GCM ciphertext & its tag. */
const sealEnvelope = async (
  keys: FollowKeys,
  context: EnvelopeContext,
  plaintext: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = await crypto.subtle.encrypt(
    {
      additionalData: envelopeAdditionalData(keys.mailboxIdBytes, context),
      iv: nonce,
      name: "AES-GCM",
    },
    keys.sealKey,
    plaintext,
  );
  const envelope = new Uint8Array(NONCE_BYTES + ciphertext.byteLength);
  envelope.set(nonce);
  envelope.set(new Uint8Array(ciphertext), NONCE_BYTES);
  return envelope;
};

/** An envelope that fails authentication: tampered, truncated, or sealed for another mailbox. */
class EnvelopeError extends Error {
  override name = "EnvelopeError";
}

const openEnvelope = async (
  keys: FollowKeys,
  context: EnvelopeContext,
  envelope: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  if (envelope.length < NONCE_BYTES + TAG_BYTES) {
    throw new EnvelopeError("Envelope too short");
  }
  try {
    const plaintext = await crypto.subtle.decrypt(
      {
        additionalData: envelopeAdditionalData(keys.mailboxIdBytes, context),
        iv: envelope.subarray(0, NONCE_BYTES),
        name: "AES-GCM",
      },
      keys.sealKey,
      envelope.subarray(NONCE_BYTES),
    );
    return new Uint8Array(plaintext);
  } catch (error) {
    throw new EnvelopeError("Envelope failed authentication", { cause: error });
  }
};

export { envelopeAdditionalData, EnvelopeError, isCounter, openEnvelope, sealEnvelope };
export type { EnvelopeContext };
