import { error as httpError, isHttpError } from "@sveltejs/kit";
import { env } from "cloudflare:workers";

import type { GitHubAppCredentials } from "#lib/server/github-app-auth.js";
import { GitHubAppAuthError, installationTokens } from "#lib/server/github-app-auth.js";
import { hasText } from "#lib/utils/has-text.js";
import {
  HTTP_BAD_REQUEST,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNAUTHORIZED,
} from "#lib/utils/http-status.js";

import type { FeedbackPayload } from "./feedback-payload.js";
import { buildIssueBody, deriveTitle, fitsIssueBody } from "./issue-text.js";
import { withTimeout } from "./with-timeout.js";

const REPO_OWNER = "mrh-is";

const REPO_NAME = "mistria-fyi";

const GITHUB_API = "https://api.github.com";

const MAX_GITHUB_ERROR_LOG_LENGTH = 200;

const GITHUB_TIMEOUT_MS = 10_000;

interface GitHubFailureDiagnostics {
  readonly acceptedPermissions: null | string;
  readonly message?: string;
  readonly requestId: null | string;
  readonly status: number;
}

const GITHUB_APP_VARIABLES = [
  "GITHUB_APP_ID",
  "GITHUB_APP_INSTALLATION_ID",
  "GITHUB_APP_PRIVATE_KEY",
] as const;

const GITHUB_UNAVAILABLE_MESSAGE =
  "Feedback service temporarily unavailable. Please try again later or copy your message.";

const getGitHubFailureDiagnostics = async (
  response: Response,
): Promise<GitHubFailureDiagnostics> => {
  let message: string | undefined;

  try {
    const body = (await response.json()) as unknown;
    if (typeof body === "object" && body !== null && "message" in body) {
      const rawMessage = (body as Record<string, unknown>).message;
      if (typeof rawMessage === "string") {
        message = rawMessage.replaceAll(/\s+/gu, " ").trim().slice(0, MAX_GITHUB_ERROR_LOG_LENGTH);
      }
    }
  } catch {
    // GitHub occasionally returns an empty or non-JSON error response.
  }

  return {
    acceptedPermissions: response.headers.get("x-accepted-github-permissions"),
    message,
    requestId: response.headers.get("x-github-request-id"),
    status: response.status,
  };
};

/**
 * Exchanges App credentials for an installation token. Logs only fixed messages, statuses, & request
 * IDs: never key material, JWTs, or tokens.
 */
const getGitHubToken = async (credentials: GitHubAppCredentials): Promise<string> => {
  try {
    return await installationTokens.getToken(credentials);
  } catch (error) {
    if (error instanceof GitHubAppAuthError) {
      if (error.diagnostics) {
        console.error("GitHub App token exchange failed", error.diagnostics);
      } else {
        console.error(`GitHub App authentication failed: ${error.message}`);
      }
    } else if (error instanceof Error && error.name === "AbortError") {
      console.error("GitHub App token exchange timeout");
    } else {
      console.error("GitHub App token exchange request failed");
    }
    httpError(HTTP_SERVICE_UNAVAILABLE, GITHUB_UNAVAILABLE_MESSAGE);
  }
};

/** Requires all three GitHub App settings; logs only missing variable names. */
const resolveGitHubCredentials = (): GitHubAppCredentials => {
  const appId = env.GITHUB_APP_ID?.trim();
  const installationId = env.GITHUB_APP_INSTALLATION_ID?.trim();
  const privateKeyPem = env.GITHUB_APP_PRIVATE_KEY?.trim();
  if (hasText(appId) && hasText(installationId) && hasText(privateKeyPem)) {
    return { appId, installationId, privateKeyPem };
  }

  const missingAppVariables = GITHUB_APP_VARIABLES.filter((name) => !hasText(env[name]?.trim()));
  console.error(`GitHub credentials are not configured: missing ${missingAppVariables.join(", ")}`);
  httpError(HTTP_SERVICE_UNAVAILABLE, "Feedback service temporarily unavailable");
};

interface CreatedIssue {
  readonly issueNumber: number;
  readonly issueUrl: string;
}

const postIssue = async (
  issue: Readonly<{ body: string; title: string }>,
  token: string,
  signal: AbortSignal,
): Promise<CreatedIssue> => {
  const response = await fetch(`${GITHUB_API}/repos/${REPO_OWNER}/${REPO_NAME}/issues`, {
    body: JSON.stringify({ ...issue, labels: ["user feedback"] }),
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "Mistria-Field-Guide-Feedback",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    method: "POST",
    signal,
  });
  if (response.status === HTTP_UNAUTHORIZED) {
    // GitHub no longer accepts this installation token, so the next request fetches one, unless
    // another request has already cached a newer token.
    installationTokens.clear(token);
  }
  if (!response.ok) {
    console.error("GitHub API error", await getGitHubFailureDiagnostics(response));
    httpError(HTTP_SERVICE_UNAVAILABLE, GITHUB_UNAVAILABLE_MESSAGE);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- GitHub has already filed the issue, so rejecting an odd body here would invite a duplicate
  const result = (await response.json()) as { html_url: string; number: number };
  console.info("Feedback issue created", { issueNumber: result.number });
  return { issueNumber: result.number, issueUrl: result.html_url };
};

const logIssueFailure = (error: unknown): void => {
  if (error instanceof Error && error.name === "AbortError") {
    console.error("GitHub API timeout");
  } else {
    console.error("GitHub API request failed", error);
  }
};

const fileIssue = async (payload: FeedbackPayload): Promise<CreatedIssue> => {
  const token = await getGitHubToken(resolveGitHubCredentials());
  const issue = { body: buildIssueBody(payload), title: deriveTitle(payload) };
  if (!fitsIssueBody(issue.body)) {
    httpError(HTTP_BAD_REQUEST, "Feedback too large");
  }
  try {
    return await withTimeout(GITHUB_TIMEOUT_MS, (signal) => postIssue(issue, token, signal));
  } catch (error) {
    if (isHttpError(error)) {
      throw error;
    }
    logIssueFailure(error);
    httpError(HTTP_SERVICE_UNAVAILABLE, GITHUB_UNAVAILABLE_MESSAGE);
  }
};

export { fileIssue };
