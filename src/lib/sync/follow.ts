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
import {
  finite,
  maxLength,
  minLength,
  minValue,
  number,
  optional,
  parse,
  pipe,
  safeInteger,
  safeParse,
  strictObject,
  string,
} from "valibot";

import {
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  HTTP_CONTENT_TOO_LARGE,
  HTTP_CREATED,
  HTTP_FORBIDDEN,
  HTTP_GONE,
  HTTP_NOT_FOUND,
  HTTP_OK,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
} from "#lib/utils/http-status.js";
import { isRecord } from "#lib/utils/record.js";
import {
  ENVELOPE_CONTENT_TYPE,
  FOLLOW_PROTOCOL_VERSION,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
  envelopePath,
  mailboxPath,
} from "#relay/wire";
import type { RelayState } from "#relay/wire";

/** The production origin a follow link names. */
const FOLLOW_LINK_ORIGIN = "https://mistria.fyi";

/** The sync page's path, unprefixed: the bare-path stub picks the locale & keeps the fragment. */
const FOLLOW_LINK_PATH = "/sync";

/** The relay's origin; `connect-src` allows it for HTTPS & WSS. */
const RELAY_ORIGIN = "https://relay.mistria.fyi";

/** How long a create may take, past the relay's own five seconds for checking Turnstile. */
const CREATE_TIMEOUT_MS = 30_000;
/** How long a read may take. The receiver reads in turn, so a hung one would hold up what follows. */
const READ_TIMEOUT_MS = 30_000;
/** How long a retire may take. A relay that never answers mustn't leave a code looking retired. */
const RETIRE_TIMEOUT_MS = 30_000;
/** How long an upload may take, well past the 256 KB a slow connection has to send. */
const UPLOAD_TIMEOUT_MS = 60_000;

const KEY_BYTES = 32;
const WRITE_TOKEN_BYTES = 32;
const MAILBOX_ID_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** AES-256. */
const SEAL_KEY_BYTES = 32;
const U32_BYTES = 4;
const U64_BYTES = 8;
const BITS_PER_BYTE = 8;
const MAX_U16 = 0xff_ff;
const MAX_FILE_NAME_LENGTH = 255;

const MAILBOX_ID_INFO = "mistria-follow v1 id";
const SEAL_KEY_INFO = "mistria-follow v1 seal";

const BASE64URL = /^[A-Za-z0-9_-]+$/u;

// ---------------------------------------------------------------------------------------------
// Encoding

const toBase64url = (bytes: Uint8Array<ArrayBuffer>): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "");
};

/**
 * Decodes canonical base64url of exactly `length` bytes, or `undefined`. Canonical means it
 * re-encodes to the same text, so one key has one spelling.
 */
const fromBase64url = (text: string, length: number): Uint8Array<ArrayBuffer> | undefined => {
  if (!BASE64URL.test(text)) {
    return undefined;
  }
  let binary: string;
  try {
    binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  } catch {
    return undefined;
  }
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  if (bytes.length !== length || toBase64url(bytes) !== text) {
    return undefined;
  }
  return bytes;
};

const randomBytes = (length: number): Uint8Array<ArrayBuffer> =>
  crypto.getRandomValues(new Uint8Array(length));

// ---------------------------------------------------------------------------------------------
// The follow link

/** A follow key: 32 random bytes as 43 characters of base64url. */
type FollowKey = { readonly __followKey: unique symbol } & string;

/** A relay write token: 256 random bits as 43 characters of base64url. */
type WriteToken = string;

/** A mailbox ID: the derived 128 bits as 22 characters of base64url. */
type MailboxId = string;

const generateFollowKey = (): FollowKey =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 32 random bytes in base64url, which is what a follow key is
  toBase64url(randomBytes(KEY_BYTES)) as FollowKey;

const generateWriteToken = (): WriteToken => toBase64url(randomBytes(WRITE_TOKEN_BYTES));

/** Whether `text` is a well-formed follow key. */
const isFollowKey = (text: string): text is FollowKey =>
  fromBase64url(text, KEY_BYTES) !== undefined;

/** The link a code holds. `origin` is the production site's, unless a preview shares its own. */
const buildFollowLink = (key: FollowKey, origin: string = FOLLOW_LINK_ORIGIN): string =>
  `${origin}${FOLLOW_LINK_PATH}#${key}`;

const parseUrl = (text: string): undefined | URL => {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
};

/**
 * The key in a scanned, pasted, or opened link, or `undefined` when it isn't a follow link. A
 * pasted link may leave off its scheme, & the path may carry a locale prefix (`/ja/sync`), since
 * the address bar shows one once the page opens. Any host is accepted: the key alone decides which
 * mailbox opens, so a preview's link works on that preview.
 */
const parseFollowLink = (text: string): FollowKey | undefined => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return undefined;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = parseUrl(withScheme);
  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.search !== "" ||
    !/^(?:\/[A-Za-z-]+)?\/sync\/?$/u.test(url.pathname)
  ) {
    return undefined;
  }
  const key = url.hash.slice(1);
  return isFollowKey(key) ? key : undefined;
};

// ---------------------------------------------------------------------------------------------
// Keys

/** What a follow key derives: the raw bytes, for the fixed-vector tests & the AES key import. */
interface FollowSecrets {
  mailboxId: Uint8Array<ArrayBuffer>;
  sealKey: Uint8Array<ArrayBuffer>;
}

/** What a follow key derives, ready to use. */
interface FollowKeys {
  mailboxId: MailboxId;
  /** The mailbox ID's raw bytes, which the additional data authenticates. */
  mailboxIdBytes: Uint8Array<ArrayBuffer>;
  sealKey: CryptoKey;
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

// ---------------------------------------------------------------------------------------------
// The payload inside an envelope

/** What travels inside the ciphertext beside the save, never beside it. */
interface SavePayloadHeader {
  /** The save file's name, e.g. `game-1315159680-autosave.sav`. */
  fileName: string;
  /** The save file's modification time, in Unix milliseconds. */
  modified: number;
  /** The save's in-game playtime, when the courier could read it. */
  playtime?: number;
}

interface SavePayload {
  header: SavePayloadHeader;
  /** The pruned save, in the save's own container format. */
  save: Uint8Array<ArrayBuffer>;
}

const PlaytimeSchema = pipe(number(), finite(), minValue(0));
const SavePayloadHeaderSchema = strictObject({
  fileName: pipe(string(), minLength(1), maxLength(MAX_FILE_NAME_LENGTH)),
  modified: pipe(number(), safeInteger(), minValue(0)),
  playtime: optional(PlaytimeSchema),
});

/** The plaintext: the header's JSON length (u32, big-endian), its UTF-8 JSON, then the save. */
const encodeSavePayload = ({ header, save }: SavePayload): Uint8Array<ArrayBuffer> => {
  const json = new TextEncoder().encode(JSON.stringify(parse(SavePayloadHeaderSchema, header)));
  const payload = new Uint8Array(U32_BYTES + json.length + save.length);
  new DataView(payload.buffer).setUint32(0, json.length);
  payload.set(json, U32_BYTES);
  payload.set(save, U32_BYTES + json.length);
  return payload;
};

const parsePayloadHeader = (json: Uint8Array<ArrayBuffer>): unknown => {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch (error) {
    throw new EnvelopeError("Payload header unreadable", { cause: error });
  }
};

const decodeSavePayload = (plaintext: Uint8Array<ArrayBuffer>): SavePayload => {
  if (plaintext.length < U32_BYTES) {
    throw new EnvelopeError("Payload too short");
  }
  const view = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
  const length = view.getUint32(0);
  if (U32_BYTES + length > plaintext.length) {
    throw new EnvelopeError("Payload header overruns");
  }
  const parsed = safeParse(
    SavePayloadHeaderSchema,
    parsePayloadHeader(plaintext.subarray(U32_BYTES, U32_BYTES + length)),
  );
  if (!parsed.success) {
    throw new EnvelopeError("Payload header invalid");
  }
  return { header: parsed.output, save: plaintext.slice(U32_BYTES + length) };
};

// ---------------------------------------------------------------------------------------------
// The relay

/** Why a relay request didn't do what was asked, in the terms the setup copy needs. */
type RelayFailure =
  | { kind: "paused"; until?: number }
  | { kind: "rate-limited"; retryAfterSeconds?: number }
  | { kind: "unreachable" };

/** The relay answered & said no, so the connection is fine & retrying the same request won't help. */
interface RelayRefusal {
  kind: "refused";
}

type CreateResult =
  | { kind: "conflict" }
  | { kind: "created" }
  | { kind: "retired" }
  | RelayFailure
  | RelayRefusal;

type ReadResult =
  | { counter: number; envelope: Uint8Array<ArrayBuffer>; kind: "envelope"; version: number }
  | { kind: "absent" }
  | { kind: "empty" }
  | { kind: "retired" }
  | RelayFailure;

/** `refused` is a token or mailbox the relay won't retire, which retrying can't change. */
type RetireResult = { kind: "retired" } | RelayFailure | RelayRefusal;

/**
 * What an upload did. `conflict` is a counter at or below the mailbox's high-water mark that isn't
 * an identical retry; `retired` covers a mailbox that's gone for any reason; `unsupported-version`
 * is a relay that no longer speaks this build's protocol, which only an update can fix.
 */
type UploadResult =
  | { kind: "conflict" }
  | { kind: "retired" }
  | { kind: "stored" }
  | { kind: "too-large" }
  | { kind: "unsupported-version" }
  | RelayFailure
  | RelayRefusal;

/** One sealed envelope, as it's sent & what its additional data authenticated. */
interface SealedEnvelope extends EnvelopeContext {
  envelope: Uint8Array<ArrayBuffer>;
}

interface RelayClient {
  create: (mailboxId: MailboxId, token: WriteToken, turnstile: string) => Promise<CreateResult>;
  read: (mailboxId: MailboxId) => Promise<ReadResult>;
  retire: (mailboxId: MailboxId, token: WriteToken) => Promise<RetireResult>;
  upload: (
    mailboxId: MailboxId,
    token: WriteToken,
    sealed: SealedEnvelope,
  ) => Promise<UploadResult>;
}

const stateOf = async (response: Response): Promise<{ state?: RelayState; until?: unknown }> => {
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null ? body : {};
  } catch {
    return {};
  }
};

const failureOf = async (response: Response): Promise<RelayFailure> => {
  if (response.status === HTTP_TOO_MANY_REQUESTS) {
    const retryAfter = Number(response.headers.get("Retry-After"));
    return Number.isFinite(retryAfter) && retryAfter > 0
      ? { kind: "rate-limited", retryAfterSeconds: retryAfter }
      : { kind: "rate-limited" };
  }
  if (response.status === HTTP_SERVICE_UNAVAILABLE) {
    const body = await stateOf(response);
    if (body.state === "paused") {
      return typeof body.until === "number"
        ? { kind: "paused", until: body.until }
        : { kind: "paused" };
    }
  }
  return { kind: "unreachable" };
};

/** What each status means for one kind of request; any other status is a {@link RelayFailure}. */
type RelayAnswers<Result> = Partial<Record<number, Result>>;

/** A missing or wrong token, or a failed Turnstile check: an answer, not a lost connection. */
const REFUSALS: RelayAnswers<RelayRefusal> = {
  [HTTP_FORBIDDEN]: { kind: "refused" },
  [HTTP_UNAUTHORIZED]: { kind: "refused" },
};

const CREATE_ANSWERS: RelayAnswers<CreateResult> = {
  ...REFUSALS,
  [HTTP_CONFLICT]: { kind: "conflict" },
  [HTTP_CREATED]: { kind: "created" },
  [HTTP_GONE]: { kind: "retired" },
  [HTTP_OK]: { kind: "created" },
};

const RETIRE_ANSWERS: RelayAnswers<RetireResult> = {
  ...REFUSALS,
  // A `410` is also a terminal acknowledgment: an earlier attempt landed.
  [HTTP_GONE]: { kind: "retired" },
  [HTTP_NOT_FOUND]: { kind: "refused" },
  [HTTP_OK]: { kind: "retired" },
};

const UPLOAD_ANSWERS: RelayAnswers<UploadResult> = {
  ...REFUSALS,
  [HTTP_CONFLICT]: { kind: "conflict" },
  [HTTP_CONTENT_TOO_LARGE]: { kind: "too-large" },
  [HTTP_GONE]: { kind: "retired" },
  [HTTP_NOT_FOUND]: { kind: "retired" },
  [HTTP_OK]: { kind: "stored" },
};

/** A fresh copy each time, so a caller that changes its answer can't change a later one. */
const answerFrom = async <Result extends object>(
  answers: RelayAnswers<Result>,
  response: Response,
): Promise<RelayFailure | Result> => {
  const answer = answers[response.status];
  return answer ? { ...answer } : failureOf(response);
};

const uploadAnswer = async (response: Response): Promise<UploadResult> => {
  if (response.status === HTTP_BAD_REQUEST) {
    const body = await stateOf(response);
    return { kind: body.state === "unsupported-version" ? "unsupported-version" : "unreachable" };
  }
  return answerFrom(UPLOAD_ANSWERS, response);
};

const readAnswer = async (response: Response): Promise<ReadResult> => {
  switch (response.status) {
    case HTTP_GONE: {
      return { kind: "retired" };
    }
    case HTTP_NOT_FOUND: {
      return { kind: "absent" };
    }
    case HTTP_OK: {
      return readMailbox(response);
    }
    default: {
      return failureOf(response);
    }
  }
};

const readMailbox = async (response: Response): Promise<ReadResult> => {
  if (response.headers.get("Content-Type")?.startsWith(ENVELOPE_CONTENT_TYPE) === true) {
    return readEnvelope(response);
  }
  const body = await stateOf(response);
  return { kind: body.state === "empty" ? "empty" : "unreachable" };
};

const readEnvelope = async (response: Response): Promise<ReadResult> => {
  const counter = Number(response.headers.get(SYNC_COUNTER_HEADER));
  const version = Number(response.headers.get(SYNC_VERSION_HEADER));
  if (!isCounter(counter) || !Number.isInteger(version)) {
    return { kind: "unreachable" };
  }
  try {
    const envelope = new Uint8Array(await response.arrayBuffer());
    return { counter, envelope, kind: "envelope", version };
  } catch {
    return { kind: "unreachable" };
  }
};

const uploadRequest = (
  token: WriteToken,
  { counter, envelope, version }: SealedEnvelope,
): RequestInit => ({
  body: envelope,
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": ENVELOPE_CONTENT_TYPE,
    [SYNC_COUNTER_HEADER]: String(counter),
    [SYNC_VERSION_HEADER]: String(version),
  },
  method: "PUT",
  signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
});

/** The relay's wire contract (`relay/README.md` § Wire contract) as plain results. */
const createRelayClient = (
  origin: string = RELAY_ORIGIN,
  fetcher: typeof fetch = (...args) => fetch(...args),
): RelayClient => {
  const mailboxUrl = (id: MailboxId) => `${origin}${mailboxPath(id)}`;
  /** The relay's response, or `undefined` when none arrived. */
  const send = async (url: string, init: RequestInit): Promise<Response | undefined> => {
    try {
      return await fetcher(url, { cache: "no-store", credentials: "omit", ...init });
    } catch {
      return undefined;
    }
  };

  return {
    async create(mailboxId, token, turnstile) {
      const response = await send(mailboxUrl(mailboxId), {
        body: JSON.stringify({ turnstile }),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        method: "POST",
        signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
      });
      return response ? answerFrom(CREATE_ANSWERS, response) : { kind: "unreachable" };
    },
    async read(mailboxId) {
      const response = await send(mailboxUrl(mailboxId), {
        method: "GET",
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      return response ? readAnswer(response) : { kind: "unreachable" };
    },
    async retire(mailboxId, token) {
      const response = await send(mailboxUrl(mailboxId), {
        headers: { Authorization: `Bearer ${token}` },
        method: "DELETE",
        signal: AbortSignal.timeout(RETIRE_TIMEOUT_MS),
      });
      return response ? answerFrom(RETIRE_ANSWERS, response) : { kind: "unreachable" };
    },
    async upload(mailboxId, token, sealed) {
      const url = `${origin}${envelopePath(mailboxId)}`;
      const response = await send(url, uploadRequest(token, sealed));
      return response ? uploadAnswer(response) : { kind: "unreachable" };
    },
  };
};

/** What the relay pushes over a mailbox's socket: its state on connecting, then each change. */
type MailboxPush = Extract<ReadResult, { kind: "empty" | "envelope" | "retired" }>;

const parseJson = (data: unknown): unknown => {
  try {
    return typeof data === "string" ? JSON.parse(data) : undefined;
  } catch {
    return undefined;
  }
};

/** A push's JSON, or `undefined` when it isn't one this client understands. */
const parseMailboxPush = (data: unknown): MailboxPush | undefined => {
  const message = parseJson(data);
  if (!isRecord(message)) {
    return undefined;
  }
  switch (message.state) {
    case "empty":
    case "retired": {
      return { kind: message.state };
    }
    case "envelope": {
      return parseEnvelopePush(message);
    }
    default: {
      return undefined;
    }
  }
};

const parseEnvelopePush = ({
  counter,
  envelope: encoded,
  version,
}: Record<string, unknown>): MailboxPush | undefined => {
  if (
    typeof encoded !== "string" ||
    !isCounter(counter) ||
    typeof version !== "number" ||
    !Number.isInteger(version)
  ) {
    return undefined;
  }
  try {
    const envelope = Uint8Array.from(atob(encoded), (char) => char.codePointAt(0) ?? 0);
    return { counter, envelope, kind: "envelope", version };
  } catch {
    return undefined;
  }
};

interface MailboxSubscriber {
  /** The socket closed or never opened; nothing more will arrive on this subscription. */
  onclose: () => void;
  onpush: (push: MailboxPush) => void;
}

const openSocket = (url: string, Socket: typeof WebSocket): undefined | WebSocket => {
  try {
    return new Socket(url);
  } catch {
    return undefined;
  }
};

interface MailboxConnection {
  origin?: string;
  Socket?: typeof WebSocket;
}

/**
 * Subscribes to a mailbox over the relay's hibernating WebSocket. Returns a function that closes
 * it, after which neither handler runs. Read-only: any message a client sent would close the socket.
 */
const subscribeToMailbox = (
  mailboxId: MailboxId,
  { onclose, onpush }: MailboxSubscriber,
  { origin = RELAY_ORIGIN, Socket = WebSocket }: MailboxConnection = {},
): (() => void) => {
  let closed = false;
  const end = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    onclose();
  };
  const socket = openSocket(`${origin.replace(/^http/u, "ws")}${mailboxPath(mailboxId)}`, Socket);
  if (!socket) {
    queueMicrotask(end);
    return () => {
      closed = true;
    };
  }
  socket.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (closed) {
      return;
    }
    const push = parseMailboxPush(event.data);
    if (push) {
      onpush(push);
    }
  });
  socket.addEventListener("close", end);
  socket.addEventListener("error", end);
  return () => {
    closed = true;
    socket.close();
  };
};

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
export {
  buildFollowLink,
  createRelayClient,
  decodeSavePayload,
  deriveFollowKeys,
  deriveFollowSecrets,
  encodeSavePayload,
  envelopeAdditionalData,
  EnvelopeError,
  FOLLOW_LINK_ORIGIN,
  FOLLOW_LINK_PATH,
  fromBase64url,
  generateFollowKey,
  generateWriteToken,
  isFollowKey,
  MAILBOX_ID_INFO,
  mailboxIdFor,
  openEnvelope,
  openEnvelopeRead,
  openFollowKey,
  parseFollowLink,
  parseMailboxPush,
  pendingRetireFor,
  RELAY_ORIGIN,
  SEAL_KEY_INFO,
  sealEnvelope,
  shareNewCode,
  subscribeToMailbox,
  toBase64url,
};
export type {
  CreateResult,
  EnvelopeContext,
  FollowKey,
  FollowKeys,
  FollowSecrets,
  MailboxId,
  MailboxPush,
  MailboxSubscriber,
  OpenResult,
  PendingRetire,
  ReadResult,
  RelayClient,
  RelayFailure,
  RelayRefusal,
  RetireResult,
  SavePayload,
  SavePayloadHeader,
  SealedEnvelope,
  SharedCode,
  ShareResult,
  UploadResult,
  WriteToken,
};
