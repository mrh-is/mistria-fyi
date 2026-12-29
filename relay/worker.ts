import type { Stateful } from "#lib/utils/mutable.js";

import { clientBucket, clientPrefix } from "./client-address.js";
import { failureKind, recordFailure } from "./failures.js";
import {
  HTTP_BAD_REQUEST,
  HTTP_CONTENT_TOO_LARGE,
  HTTP_FORBIDDEN,
  HTTP_METHOD_NOT_ALLOWED,
  HTTP_NOT_FOUND,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNAUTHORIZED,
} from "./http-status.js";
import { pauseEnd, setPause } from "./pause.js";
import type { Env, FailureKind } from "./shared.js";
import {
  FAILURE_HEADER,
  MAX_ENVELOPE,
  MAX_SMALL_BODY,
  MINUTE,
  bearer,
  bodyBytes,
  control,
  failed,
  isFailureKind,
  json,
  paused,
  rateLimited,
  sameSecret,
} from "./shared.js";
import {
  MAILBOX_ROUTE,
  SYNC_COUNTER_HEADER,
  SYNC_VERSION_HEADER,
  isEnvelopeSuffix,
} from "./wire.js";

const isAdmin = async (request: Request, env: Env): Promise<boolean> =>
  Boolean(env.ADMIN_TOKEN) &&
  (await sameSecret(request.headers.get("Authorization") ?? "", `Bearer ${env.ADMIN_TOKEN}`));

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

/** The largest body each action may send. The other actions send none. */
const BODY_LIMITS: Partial<Record<MailboxAction, number>> = {
  create: MAX_SMALL_BODY,
  upload: MAX_ENVELOPE,
};

/** Sends an allowed action to its mailbox. A create carries its client's rate-limit bucket. */
const forward = async (
  request: Request,
  env: Env,
  {
    action,
    id,
    prefix,
  }: Readonly<{ action: MailboxAction; id: string; prefix: string | undefined }>,
): Promise<Response> => {
  const headers = forwardedHeaders(request);
  if (action === "create" && prefix !== undefined) {
    headers.set("X-Relay-Client", await clientBucket(prefix, env.IP_RATE_SECRET));
  }
  // Buffer bounded network input before any mailbox lock; a slow uplink cannot block followers.
  const limit = BODY_LIMITS[action];
  const body = limit === undefined ? undefined : await bodyBytes(request, limit);
  if (limit !== undefined && !body) {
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
  prefix: string | undefined,
  env: Env,
): Promise<Response | undefined> => {
  if (action === "create" || action === "read") {
    const refusal =
      prefix === undefined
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
  [, id, suffix]: readonly string[],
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
    return new Response(undefined, { status: 204 });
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
  async fetch(request: Request, env: Env, ctx: Stateful<ExecutionContext>): Promise<Response> {
    const { failure, response } = await attempt(request, env);
    if (failure) {
      recordFailure(env, ctx, failure);
    }
    return publicResponse(response);
  },
} satisfies ExportedHandler<Env>;
