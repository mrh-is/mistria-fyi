import {
  HTTP_BAD_REQUEST,
  HTTP_CONTENT_TOO_LARGE,
  HTTP_FORBIDDEN,
  HTTP_METHOD_NOT_ALLOWED,
  HTTP_NOT_FOUND,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNAUTHORIZED,
} from "./http-status.js";
import {
  FAILURE_HEADER,
  HEX_RADIX,
  HOUR,
  MAX_ENVELOPE,
  MAX_SMALL_BODY,
  MINUTE,
  bearer,
  bodyBytes,
  control,
  encoder,
  failed,
  isFailureKind,
  json,
  paused,
  rateLimited,
  sameSecret,
  toHex,
} from "./shared.js";
import type { Env, FailureKind } from "./shared.js";
import {
  MAILBOX_ROUTE,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
  isEnvelopeSuffix,
} from "./wire.js";

/** An isolate sends its pending counts at most this often, so an outage can't flood the singleton. */
const FAILURE_FLUSH_INTERVAL = 10_000;
/** How long a Worker isolate trusts its last look at the kill switch. See relay/README.md. */
const PAUSE_CHECK_INTERVAL = 30_000;
/** This isolate's last look at the kill switch; `until` is 0 when no pause was ever set. */
let pauseCheck: { checkedAt: number; until: number } | undefined;
/** Failures this isolate hasn't sent yet, & when it last sent some. */
const pendingFailures = new Map<FailureKind, number>();
let lastFailureFlush = 0;
let scheduledFailureFlush: { due: number } | undefined;

/**
 * Names an exception by allowlisted traits only: the runtime's `overloaded` & `retryable` flags
 * mark Durable Object & storage trouble, & the built-in error types a code bug throws. The message
 * never leaves this function.
 */
const failureKind = (error: unknown): FailureKind => {
  if (typeof error === "object" && error !== null) {
    const flags = error as { overloaded?: unknown; retryable?: unknown };
    if (flags.overloaded === true) {
      return "object-overloaded";
    }
    if (flags.retryable === true) {
      return "object-transient";
    }
  }
  if (
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError
  ) {
    return "code-error";
  }
  return "unexpected-error";
};

/**
 * Counts a failure & schedules at most one flush per isolate, even if no more requests arrive.
 * The request scheduling the flush keeps its own timer & send alive after the response.
 */
const recordFailure = (env: Env, ctx: ExecutionContext, kind: FailureKind): void => {
  pendingFailures.set(kind, (pendingFailures.get(kind) ?? 0) + 1);
  const now = Date.now();
  // If a request's timer was canceled, a later failure can take over once it was due.
  if (scheduledFailureFlush && now < scheduledFailureFlush.due) {
    return;
  }
  // The clock can move back, so wait no longer than one interval.
  const flush = {
    due:
      now +
      Math.min(
        FAILURE_FLUSH_INTERVAL,
        Math.max(0, lastFailureFlush + FAILURE_FLUSH_INTERVAL - now),
      ),
  };
  scheduledFailureFlush = flush;
  ctx.waitUntil(flushFailures(env, flush));
};

const flushFailures = async (env: Env, flush: { due: number }): Promise<void> => {
  const delay = flush.due - Date.now();
  if (delay > 0) {
    await scheduler.wait(delay);
  }
  if (scheduledFailureFlush === flush) {
    scheduledFailureFlush = undefined;
    await sendFailures(env);
  }
};

const sendFailures = async (env: Env): Promise<void> => {
  lastFailureFlush = Date.now();
  const batch = JSON.stringify(Object.fromEntries(pendingFailures));
  pendingFailures.clear();
  try {
    await control(env).fetch("https://control/failure", { body: batch, method: "POST" });
  } catch {
    // The singleton may share the outage being counted.
  }
};

const isAdmin = async (request: Request, env: Env): Promise<boolean> =>
  Boolean(env.ADMIN_TOKEN) &&
  (await sameSecret(request.headers.get("Authorization") ?? "", `Bearer ${env.ADMIN_TOKEN}`));

/**
 * The kill switch's end time, from this isolate's cache when it's fresh. A pause reaches every
 * isolate within {@link PAUSE_CHECK_INTERVAL}, so reads & uploads skip the singleton otherwise.
 */
const pauseEnd = async (env: Env): Promise<number> => {
  const now = Date.now();
  if (
    pauseCheck &&
    now >= pauseCheck.checkedAt &&
    now < pauseCheck.checkedAt + PAUSE_CHECK_INTERVAL
  ) {
    return pauseCheck.until;
  }
  const gate = await control(env).fetch("https://control/gate");
  if (!gate.ok) {
    throw new Error("Relay control gate failed");
  }
  const { until } = await gate.json<{ until: number }>();
  // An admin pause this isolate handled meanwhile is newer than this answer; keep it.
  if (!pauseCheck || pauseCheck.checkedAt <= now) {
    pauseCheck = { checkedAt: now, until };
  }
  return until;
};

const IPV4_PARTS = 4;
const MAX_BYTE = 255;
const BITS_PER_BYTE = 8;
const IPV6_GROUPS = 8;
/** An IPv6 group is 16 bits: four hexadecimal digits. */
const IPV6_GROUP_DIGITS = 4;
/** The groups that make up a /64 prefix. */
const IPV6_PREFIX_GROUPS = 4;
/** `::ffff:0:0/96`, which spells an IPv4 address in IPv6: five zero groups, then this one. */
const IPV4_MAPPED_ZERO_GROUPS = 5;
const IPV4_MAPPED_MARKER = 0xff_ff;

/** An IPv6 address's eight groups, or `undefined` when it isn't one. */
const ipv6Groups = (ip: string): number[] | undefined => {
  if (!/^[\da-f:.]+$/iu.test(ip)) {
    return undefined;
  }
  let canonical: string;
  try {
    canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  } catch {
    return undefined;
  }
  const [head = [], tail = []] = canonical.split("::").map((side) => (side ? side.split(":") : []));
  const zeros = Array.from({ length: IPV6_GROUPS - head.length - tail.length }, () => "0");
  return [...head, ...zeros, ...tail].map((group) => Number.parseInt(group, HEX_RADIX));
};

/** Canonical IPv4 address or IPv6 /64; temporary IPv6 addresses share one budget. */
const clientPrefix = (ip: string): null | string => {
  if (!ip.includes(":")) {
    const parts = ip.split(".");
    return parts.length === IPV4_PARTS &&
      parts.every((part) => /^\d{1,3}$/u.test(part) && Number(part) <= MAX_BYTE)
      ? parts.map(Number).join(".")
      : null;
  }
  const groups = ipv6Groups(ip);
  if (!groups) {
    return null;
  }
  if (
    groups.slice(0, IPV4_MAPPED_ZERO_GROUPS).every((group) => group === 0) &&
    groups[IPV4_MAPPED_ZERO_GROUPS] === IPV4_MAPPED_MARKER
  ) {
    // IPv4-mapped IPv6 uses the same address budget as its dotted-decimal spelling.
    return groups
      .slice(IPV4_MAPPED_ZERO_GROUPS + 1)
      .flatMap((group) => [group >> BITS_PER_BYTE, group & MAX_BYTE])
      .join(".");
  }
  return `${groups
    .slice(0, IPV6_PREFIX_GROUPS)
    .map((group) => group.toString(HEX_RADIX).padStart(IPV6_GROUP_DIGITS, "0"))
    .join(":")}/64`;
};

const clientBucket = async (prefix: string, secret: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const hour = Math.floor(Date.now() / HOUR);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`sync-create:${hour}:${prefix}`),
  );
  // Deliberately many-to-one: no recoverable per-address pseudonym enters SQLite or its backups.
  return toHex(new Uint8Array(signature).subarray(0, 2));
};

type MailboxAction = "create" | "read" | "retire" | "upload";

const ACTION_BY_METHOD: ReadonlyMap<string, MailboxAction> = new Map([
  ["DELETE", "retire"],
  ["GET", "read"],
  ["POST", "create"],
]);

const mailboxAction = (method: string, suffix: string | undefined): MailboxAction | undefined => {
  if (isEnvelopeSuffix(suffix)) {
    return method === "PUT" ? "upload" : undefined;
  }
  return suffix === undefined ? ACTION_BY_METHOD.get(method) : undefined;
};

const setPause = async (request: Request, env: Env): Promise<Response> => {
  const body = await bodyBytes(request, MAX_SMALL_BODY);
  if (!body) {
    return json("too-large", HTTP_CONTENT_TOO_LARGE);
  }
  const response = await control(env).fetch(
    new Request("https://control/pause", { body, method: "PUT" }),
  );
  if (response.ok) {
    // This isolate applies its own change at once; the others within the check interval.
    const { until } = await response.clone().json<{ until: number }>();
    pauseCheck = { checkedAt: Date.now(), until };
  }
  return response;
};

const readFailures = (_request: Request, env: Env): Promise<Response> =>
  control(env).fetch("https://control/failures");

const ADMIN_ROUTES: ReadonlyMap<string, (request: Request, env: Env) => Promise<Response>> =
  new Map([
    ["GET /v1/admin/failures", readFailures],
    ["PUT /v1/admin/pause", setPause],
  ]);

/** Spends one request from the client's budget, or returns the refusal. */
const limitClient = async (
  action: "create" | "read",
  prefix: string,
  env: Env,
): Promise<Response | undefined> => {
  if (
    action === "create" &&
    (!env.IP_RATE_SECRET || !env.TURNSTILE_SECRET || !env.TURNSTILE_HOSTNAME)
  ) {
    return failed("secret-missing");
  }
  const limiter = action === "create" ? env.CREATE_RATE : env.READ_RATE;
  const { success } = await limiter.limit({ key: prefix });
  return success ? undefined : rateLimited(Date.now() + MINUTE);
};

const FORWARDED_HEADERS = [
  "Authorization",
  "Content-Type",
  SYNC_VERSION_HEADER,
  SYNC_COUNTER_HEADER,
  "If-None-Match",
  "Upgrade",
];

/** Never forward the client address, cookies, or incidental headers. */
const forwardedHeaders = (request: Request): Headers => {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return headers;
};

/** The body an action sends, `undefined` when it sends none, or `null` when it's too large. */
const actionBody = async (
  action: MailboxAction,
  request: Request,
): Promise<ArrayBuffer | null | undefined> => {
  if (action !== "create" && action !== "upload") {
    return undefined;
  }
  return bodyBytes(request, action === "upload" ? MAX_ENVELOPE : MAX_SMALL_BODY);
};

/** Sends an allowed action to its mailbox. A create carries its client's rate-limit bucket. */
const forward = async (
  request: Request,
  env: Env,
  { action, id, prefix }: { action: MailboxAction; id: string; prefix: null | string },
): Promise<Response> => {
  const headers = forwardedHeaders(request);
  if (action === "create" && prefix !== null) {
    headers.set("X-Relay-Client", await clientBucket(prefix, env.IP_RATE_SECRET));
  }
  // Buffer bounded network input before any mailbox lock; a slow uplink cannot block followers.
  const body = await actionBody(action, request);
  if (body === null) {
    return json("too-large", HTTP_CONTENT_TOO_LARGE);
  }
  // The URL names only the action, so no query string or other part of the client's URL goes along.
  return env.MAILBOXES.get(env.MAILBOXES.idFromName(id)).fetch(
    new Request(`https://mailbox/${action}`, { body, headers, method: request.method }),
  );
};

/** Refuses a request over its client's budget, or any but a retire while the relay is paused. */
const refuse = async (
  action: MailboxAction,
  prefix: null | string,
  env: Env,
): Promise<Response | undefined> => {
  if (action === "create" || action === "read") {
    const refusal =
      prefix === null
        ? json("bad-request", HTTP_BAD_REQUEST)
        : await limitClient(action, prefix, env);
    if (refusal) {
      return refusal;
    }
  }
  if (action === "retire") {
    return undefined;
  }
  const until = await pauseEnd(env);
  return until > Date.now() ? paused(until) : undefined;
};

const routeMailbox = async (
  request: Request,
  env: Env,
  [, id, suffix]: RegExpExecArray,
): Promise<Response> => {
  const action = mailboxAction(request.method, suffix);
  if (!action) {
    return json("method-not-allowed", HTTP_METHOD_NOT_ALLOWED);
  }
  if (action !== "read" && bearer(request) === undefined) {
    return json("unauthorized", HTTP_UNAUTHORIZED);
  }
  const prefix = clientPrefix(request.headers.get("CF-Connecting-IP") ?? "");
  const refusal = await refuse(action, prefix, env);
  return refusal ?? forward(request, env, { action, id, prefix });
};

const route = async (request: Request, env: Env): Promise<Response> => {
  const url = new URL(request.url);
  if (url.search) {
    return json("bad-request", HTTP_BAD_REQUEST);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  const adminRoute = ADMIN_ROUTES.get(`${request.method} ${url.pathname}`);
  if (adminRoute) {
    return (await isAdmin(request, env))
      ? adminRoute(request, env)
      : json("forbidden", HTTP_FORBIDDEN);
  }
  const match = MAILBOX_ROUTE.exec(url.pathname);
  return match ? routeMailbox(request, env, match) : json("not-found", HTTP_NOT_FOUND);
};

const RESPONSE_HEADERS = {
  "Access-Control-Allow-Headers": `Authorization, Content-Type, ${SYNC_VERSION_HEADER}, ${SYNC_COUNTER_HEADER}, If-None-Match`,
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": `ETag, ${SYNC_VERSION_HEADER}, ${SYNC_COUNTER_HEADER}, Retry-After`,
  "Access-Control-Max-Age": "7200",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

/** The response a client gets: the public headers on, & the failure kind off. */
const publicResponse = (response: Response): Response => {
  const headers = new Headers(response.headers);
  headers.delete(FAILURE_HEADER);
  for (const [name, value] of Object.entries(RESPONSE_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    headers,
    status: response.status,
    webSocket: response.webSocket,
  });
};

/** The route's response, with the kind of failure to count, if any. */
const attempt = async (
  request: Request,
  env: Env,
): Promise<{ failure: FailureKind | undefined; response: Response }> => {
  try {
    const response = await route(request, env);
    const reported = response.headers.get(FAILURE_HEADER);
    return { failure: isFailureKind(reported) ? reported : undefined, response };
  } catch (error) {
    // No request, error, address, token, or payload logging: only a fixed kind is counted.
    return {
      failure: failureKind(error),
      response: json("unavailable", HTTP_SERVICE_UNAVAILABLE),
    };
  }
};

export { Mailbox } from "./mailbox.js";
export { RelayControl } from "./relay-control.js";
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { failure, response } = await attempt(request, env);
    if (failure) {
      recordFailure(env, ctx, failure);
    }
    return publicResponse(response);
  },
} satisfies ExportedHandler<Env>;
