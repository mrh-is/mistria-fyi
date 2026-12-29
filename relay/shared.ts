import type { RelayState } from "./wire.js";

interface Env {
  ADMIN_TOKEN: string;
  CONTROL: DurableObjectNamespace;
  CREATE_RATE: RateLimit;
  IP_RATE_SECRET: string;
  MAILBOXES: DurableObjectNamespace;
  READ_RATE: RateLimit;
  TURNSTILE_HOSTNAME: string;
  TURNSTILE_SECRET: string;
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
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_ENVELOPE = 256 * 1024;
const encoder = new TextEncoder();

const json = (state: RelayState, status = 200): Response => Response.json({ state }, { status });

const rateLimited = (retryAt: number): Response =>
  Response.json({ state: "rate-limited" } satisfies { state: RelayState }, {
    headers: { "Retry-After": String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))) },
    status: 429,
  });

const paused = (until: number): Response =>
  Response.json({ state: "paused", until } satisfies { state: RelayState; until: number }, {
    headers: { "Retry-After": String(Math.max(1, Math.ceil((until - Date.now()) / 1000))) },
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

const hash = async (value: ArrayBuffer | string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    typeof value === "string" ? encoder.encode(value) : value,
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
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

/** Bound actual streamed bytes; Content-Length is neither required nor trusted. */
const bodyBytes = async (request: Request, maximum: number): Promise<ArrayBuffer | null> => {
  if (Number(request.headers.get("Content-Length")) > maximum) {
    return null;
  }
  const stream: null | ReadableStream<Uint8Array> = request.body;
  const reader = stream?.getReader();
  if (!reader) {
    return new ArrayBuffer(0);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- A bounded stream must be consumed sequentially.
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    length += value.byteLength;
    if (length > maximum) {
      // oxlint-disable-next-line no-await-in-loop -- Cancel this reader before rejecting its body.
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result.buffer;
};

const smallJson = async (request: Request): Promise<null | Record<string, unknown>> => {
  const bytes = await bodyBytes(request, 4096);
  if (!bytes) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(value) ? value : null;
  } catch {
    return null;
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
  HOUR,
  isFailureKind,
  isRecord,
  json,
  MAX_ENVELOPE,
  MINUTE,
  paused,
  rateLimited,
  sameSecret,
  smallJson,
};
export type { Env, FailureKind };
