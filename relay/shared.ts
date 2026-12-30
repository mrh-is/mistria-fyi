import { HTTP_OK } from "./http-status.js";
import type { RelayState } from "./wire.js";

interface Env {
  readonly ADMIN_TOKEN: string;
  readonly CONTROL: Readonly<DurableObjectNamespace>;
  readonly CREATE_RATE: Readonly<RateLimit>;
  readonly IP_RATE_SECRET: string;
  readonly MAILBOXES: Readonly<DurableObjectNamespace>;
  readonly READ_RATE: Readonly<RateLimit>;
  readonly TURNSTILE_HOSTNAME: string;
  readonly TURNSTILE_SECRET: string;
}

/**
 * The only failure kinds the relay records, as daily counts. A kind names where & how a request
 * failed, never what it carried: no request data, identifiers, tokens, or exception text.
 */
const FAILURE_KINDS = [
  "code-error",
  "object-overloaded",
  "object-transient",
  "secret-missing",
  "siteverify-secret-rejected",
  "siteverify-unreachable",
  "unexpected-error",
] as const;
type FailureKind = (typeof FAILURE_KINDS)[number];
/** Carries a kind from a Durable Object to the Worker, which strips it before responding. */
const FAILURE_HEADER = "X-Relay-Failure";

const MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOUR = MINUTES_PER_HOUR * MINUTE;
const HOURS_PER_DAY = 24;
const DAY = HOURS_PER_DAY * HOUR;
const MS_PER_SECOND = 1000;
const MAX_ENVELOPE = 262_144;
/** The largest body a request other than an upload may have. */
const MAX_SMALL_BODY = 4096;
const HEX_RADIX = 16;
const encoder = new TextEncoder();

const json = (state: RelayState, status = HTTP_OK): Response =>
  Response.json({ state }, { status });

/** The whole seconds until `time`, at least one, as a header value. */
const secondsUntil = (time: number): string => {
  const seconds = Math.ceil((time - Date.now()) / MS_PER_SECOND);
  return String(Math.max(1, seconds));
};

const rateLimited = (retryAt: number): Response =>
  Response.json({ state: "rate-limited" } satisfies { state: RelayState }, {
    headers: {
      "Retry-After": secondsUntil(retryAt),
    },
    status: 429,
  });

const paused = (until: number): Response =>
  Response.json({ state: "paused", until } satisfies { state: RelayState; until: number }, {
    headers: {
      "Retry-After": secondsUntil(until),
    },
    status: 503,
  });

/** A `503 unavailable` that tells the Worker which kind of failure to count. */
const failed = (kind: FailureKind): Response =>
  Response.json({ state: "unavailable" } satisfies { state: RelayState }, {
    headers: { [FAILURE_HEADER]: kind },
    status: 503,
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFailureKind = (value: null | string): value is FailureKind =>
  FAILURE_KINDS.some((kind) => kind === value);

const bearer = (request: Request): string | undefined =>
  /^Bearer (?<token>[A-Za-z0-9_-]{43})$/u.exec(request.headers.get("Authorization") ?? "")?.[1];

/** Bytes as lowercase hexadecimal text. */
const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(HEX_RADIX).padStart(2, "0")).join("");

const hash = async (value: ArrayBuffer | string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    typeof value === "string" ? encoder.encode(value) : value,
  );
  return toHex(new Uint8Array(digest));
};

/** Compare fixed-size secrets without a content-dependent early return. */
const sameSecret = async (left: string, right: string): Promise<boolean> => {
  const [leftHash, rightHash] = await Promise.all([hash(left), hash(right)]);
  let difference = 0;
  for (let index = 0; index < leftHash.length; index++) {
    difference |= (leftHash.codePointAt(index) ?? 0) ^ (rightHash.codePointAt(index) ?? 0);
  }
  return difference === 0;
};

/** The chunks of a body, or `undefined` once they pass `maximum`. */
const boundedChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maximum: number,
): Promise<Uint8Array[] | undefined> => {
  const chunks: Uint8Array[] = [];
  let length = 0;
  // oxlint-disable-next-line no-await-in-loop -- A bounded stream must be consumed sequentially.
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.byteLength;
    if (length > maximum) {
      // oxlint-disable-next-line no-await-in-loop -- Cancel this reader before rejecting its body.
      await reader.cancel();
      return undefined;
    }
    chunks.push(next.value);
  }
  return chunks;
};

const joinChunks = (chunks: readonly Uint8Array[]): ArrayBuffer => {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result.buffer;
};

/** Bound actual streamed bytes; Content-Length is neither required nor trusted. */
const bodyBytes = async (request: Request, maximum: number): Promise<ArrayBuffer | undefined> => {
  if (Number(request.headers.get("Content-Length")) > maximum) {
    return undefined;
  }
  const stream: null | ReadableStream<Uint8Array> = request.body;
  const chunks = stream ? await boundedChunks(stream.getReader(), maximum) : [];
  return chunks && joinChunks(chunks);
};

const smallJson = async (request: Request): Promise<Record<string, unknown> | undefined> => {
  const bytes = await bodyBytes(request, MAX_SMALL_BODY);
  if (!bytes) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

const control = (env: Env): DurableObjectStub =>
  env.CONTROL.get(env.CONTROL.idFromName("relay-control-v1"));

export {
  bearer,
  bodyBytes,
  control,
  DAY,
  encoder,
  failed,
  FAILURE_HEADER,
  FAILURE_KINDS,
  hash,
  HEX_RADIX,
  HOUR,
  isFailureKind,
  isRecord,
  json,
  MAX_ENVELOPE,
  MAX_SMALL_BODY,
  MINUTE,
  paused,
  rateLimited,
  sameSecret,
  smallJson,
  toHex,
};
export type { Env, FailureKind };
