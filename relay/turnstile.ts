import { HTTP_BAD_REQUEST, HTTP_FORBIDDEN } from "./http-status.js";
import { failed, json } from "./shared.js";
import type { Env } from "./shared.js";

/** The longest token Turnstile issues. */
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const SITEVERIFY_TIMEOUT_MS = 5000;

interface SiteverifyResult {
  readonly action?: string;
  readonly "error-codes"?: readonly string[];
  readonly hostname?: string;
  readonly success?: boolean;
}

/** Siteverify's answer, or `undefined` when it doesn't answer usefully. */
const siteverify = async (
  response: string,
  secret: string,
): Promise<SiteverifyResult | undefined> => {
  try {
    const verified = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      body: new URLSearchParams({ response, secret }),
      method: "POST",
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    return verified.ok ? await verified.json() : undefined;
  } catch {
    // A timeout, network error, or unreadable answer all mean the same thing here.
    return undefined;
  }
};

/** Refuses a create whose Turnstile token is missing, malformed, or rejected. */
const checkTurnstile = async (
  body: Readonly<Record<string, unknown>> | undefined,
  env: Env,
): Promise<Response | undefined> => {
  const token = body?.turnstile;
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > MAX_TURNSTILE_TOKEN_LENGTH
  ) {
    return json("bad-request", HTTP_BAD_REQUEST);
  }
  const result = await siteverify(token, env.TURNSTILE_SECRET);
  if (result === undefined) {
    return failed("siteverify-unreachable");
  }
  if (
    result["error-codes"]?.some(
      (code) => code === "invalid-input-secret" || code === "missing-input-secret",
    ) === true
  ) {
    return failed("siteverify-secret-rejected");
  }
  return result.success === true &&
    result.hostname === env.TURNSTILE_HOSTNAME &&
    result.action === "sync-create"
    ? undefined
    : json("forbidden", HTTP_FORBIDDEN);
};

export { checkTurnstile };
