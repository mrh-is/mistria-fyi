/* eslint-disable no-console -- server-side error logging */

import { error as httpError } from "@sveltejs/kit";
import { env } from "cloudflare:workers";

import { isProductionDeployment } from "#lib/server/deployment.js";
import { hasText } from "#lib/utils/has-text.js";
import { HTTP_FORBIDDEN } from "#lib/utils/http-status.js";
import { SECONDS_PER_DAY } from "#lib/utils/units.js";

import type { RequestHandler } from "./$types";
import type { FeedbackPayload } from "./feedback-payload.js";
import { validatePayload } from "./feedback-payload.js";
import { fileIssue } from "./github-issue.js";
import { readJsonBody } from "./request-body.js";
import { requireTurnstileToken, verifyVisitor } from "./turnstile.js";

/** How long a reply address stays in KV. The privacy page states this period, so change both. */
const EMAIL_RETENTION_DAYS = 90;

const EMAIL_RETENTION_SECONDS = EMAIL_RETENTION_DAYS * SECONDS_PER_DAY;

const OPTIONS: RequestHandler = ({ request, url }) => {
  const origin = request.headers.get("origin") ?? "";

  if (origin && origin !== url.origin) {
    httpError(HTTP_FORBIDDEN, "Forbidden");
  }

  return new Response(undefined, {
    headers: corsHeaders(url.origin),
    status: 204,
  });
};

const assertSameOrigin = (request: Request, url: URL): void => {
  const origin = request.headers.get("origin");
  if (!hasText(origin) || origin !== url.origin) {
    httpError(HTTP_FORBIDDEN, "Forbidden");
  }
};

/** Keeps the reply address for the issue. Returns whether it was saved; the issue stands either way. */
const saveEmail = async (issueNumber: number, email: string): Promise<boolean> => {
  try {
    const emailStore = env.FEEDBACK_EMAIL_STORE;
    if (!emailStore) {
      throw new Error("FEEDBACK_EMAIL_STORE is not configured");
    }
    await emailStore.put(
      String(issueNumber),
      JSON.stringify({ email, timestamp: new Date().toISOString() }),
      { expirationTtl: EMAIL_RETENTION_SECONDS },
    );
    return true;
  } catch (error) {
    console.error("KV write failure for issue", issueNumber, error);
    return false;
  }
};

/** Files the report & answers with its receipt. */
const submitReport = async (
  payload: FeedbackPayload,
): Promise<{ dryRun: true } | { emailSaved?: boolean; issueUrl: string }> => {
  if (!isProductionDeployment) {
    // Previews are public & hold no GitHub App secrets, so they file nothing.
    console.info("Feedback dry run: no issue filed");
    return { dryRun: true };
  }
  const { issueNumber, issueUrl } = await fileIssue(payload);
  const emailSaved = hasText(payload.email)
    ? await saveEmail(issueNumber, payload.email)
    : undefined;
  return { emailSaved, issueUrl };
};

const POST: RequestHandler = async ({ request, url }) => {
  assertSameOrigin(request, url);
  const body = await readJsonBody(request);
  const payload = validatePayload(body);
  await verifyVisitor(requireTurnstileToken(body));
  return Response.json(await submitReport(payload), { headers: corsHeaders(url.origin) });
};

const corsHeaders = (allowedOrigin: string): Record<string, string> => ({
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Max-Age": "86400",
});

export { OPTIONS, POST };
