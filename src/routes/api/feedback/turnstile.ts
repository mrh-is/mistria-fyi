/* eslint-disable no-console -- server-side error logging */
import { error as httpError, isHttpError } from "@sveltejs/kit";
import { env } from "cloudflare:workers";

import { isProductionDeployment } from "#lib/server/deployment.js";
import {
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_SERVICE_UNAVAILABLE,
} from "#lib/utils/http-status.js";
import { isRecord } from "#lib/utils/record.js";

import { withTimeout } from "./with-timeout.js";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const TURNSTILE_TIMEOUT_MS = 5000;

/** Whether Turnstile accepts the token. Throws when its answer can't be read. */
const askTurnstile = async (
  token: string,
  secretKey: string,
  signal: AbortSignal,
): Promise<boolean> => {
  const response = await fetch(TURNSTILE_VERIFY_URL, {
    body: JSON.stringify({ response: token, secret: secretKey }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal,
  });
  if (!response.ok) {
    console.error(`Turnstile API error: ${String(response.status)}`);
    httpError(HTTP_SERVICE_UNAVAILABLE, "Verification service unavailable. Please try again.");
  }
  const result: unknown = await response.json();
  if (!isRecord(result) || typeof result.success !== "boolean") {
    throw new TypeError("Turnstile's answer has no success flag");
  }
  return result.success;
};

const verifyTurnstile = async (token: string, secretKey: string): Promise<void> => {
  let accepted: boolean;
  try {
    accepted = await withTimeout(TURNSTILE_TIMEOUT_MS, (signal) =>
      askTurnstile(token, secretKey, signal),
    );
  } catch (error) {
    if (isHttpError(error)) {
      throw error;
    }
    console.error("Turnstile verification failed", error);
    httpError(HTTP_SERVICE_UNAVAILABLE, "Verification service unavailable. Please try again.");
  }
  if (!accepted) {
    httpError(HTTP_FORBIDDEN, "Verification failed. Please try again.");
  }
};

/** Production requires a Turnstile secret. A preview may not hold one, so it checks what it can. */
const verifyVisitor = async (token: string): Promise<void> => {
  const secretKey = env.TURNSTILE_SECRET_KEY;
  if (secretKey) {
    await verifyTurnstile(token, secretKey);
  } else if (isProductionDeployment) {
    console.error("TURNSTILE_SECRET_KEY is not configured");
    httpError(HTTP_SERVICE_UNAVAILABLE, "Feedback service temporarily unavailable");
  }
};

const requireTurnstileToken = (body: unknown): string => {
  const token = isRecord(body) ? body.turnstileToken : undefined;
  if (typeof token !== "string" || token.length === 0) {
    httpError(HTTP_BAD_REQUEST, "Verification token is required");
  }
  return token;
};

export { requireTurnstileToken, verifyVisitor };
