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
import type { RelayState } from "#relay/wire";
import {
  ENVELOPE_CONTENT_TYPE,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
  envelopePath,
  mailboxPath,
} from "#relay/wire";

import type { WriteToken } from "./codes.js";
import type { EnvelopeContext } from "./envelope.js";
import { isCounter } from "./envelope.js";
import type { MailboxId } from "./keys.js";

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

/** Why a relay request didn't do what was asked, in the terms the setup copy needs. */
type RelayFailure =
  | { readonly kind: "paused"; readonly until?: number }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unreachable" };

/** The relay answered & said no, so the connection is fine & retrying the same request won't help. */
interface RelayRefusal {
  readonly kind: "refused";
}

type CreateResult =
  | { readonly kind: "conflict" }
  | { readonly kind: "created" }
  | { readonly kind: "retired" }
  | RelayFailure
  | RelayRefusal;

type ReadResult =
  | {
      readonly counter: number;
      readonly envelope: Uint8Array<ArrayBuffer>;
      readonly kind: "envelope";
      readonly version: number;
    }
  | { readonly kind: "absent" }
  | { readonly kind: "empty" }
  | { readonly kind: "retired" }
  | RelayFailure;

/** `refused` is a token or mailbox the relay won't retire, which retrying can't change. */
type RetireResult = { readonly kind: "retired" } | RelayFailure | RelayRefusal;

/**
 * What an upload did. `conflict` is a counter at or below the mailbox's high-water mark that isn't
 * an identical retry; `retired` covers a mailbox that's gone for any reason; `unsupported-version`
 * is a relay that no longer speaks this build's protocol, which only an update can fix.
 */
type UploadResult =
  | { readonly kind: "conflict" }
  | { readonly kind: "retired" }
  | { readonly kind: "stored" }
  | { readonly kind: "too-large" }
  | { readonly kind: "unsupported-version" }
  | RelayFailure
  | RelayRefusal;

/** One sealed envelope, as it's sent & what its additional data authenticated. */
interface SealedEnvelope extends EnvelopeContext {
  readonly envelope: Uint8Array<ArrayBuffer>;
}

interface RelayClient {
  readonly create: (
    mailboxId: MailboxId,
    token: WriteToken,
    turnstile: string,
  ) => Promise<CreateResult>;
  readonly read: (mailboxId: MailboxId) => Promise<ReadResult>;
  readonly retire: (mailboxId: MailboxId, token: WriteToken) => Promise<RetireResult>;
  readonly upload: (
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
type RelayAnswers<Result> = Readonly<Partial<Record<number, Result>>>;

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

export { createRelayClient, RELAY_ORIGIN };
export type {
  CreateResult,
  ReadResult,
  RelayClient,
  RelayFailure,
  RelayRefusal,
  RetireResult,
  SealedEnvelope,
  UploadResult,
};
