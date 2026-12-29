/* eslint-disable no-console -- server-side error logging */
import { error as httpError, isHttpError } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { safeParse } from "valibot";

import { progressAttachment } from "#lib/feedback/progress-attachment.js";
import { SyncLogSchema } from "#lib/feedback/sync-log-schema.js";
import type { SyncLog } from "#lib/feedback/sync-log-schema.js";
import { isReportCategory } from "#lib/feedback/types.js";
import type { ReportTarget } from "#lib/feedback/types.js";
import { isProductionDeployment } from "#lib/server/deployment.js";
import { GitHubAppAuthError, installationTokens } from "#lib/server/github-app-auth.js";
import type { GitHubAppCredentials } from "#lib/server/github-app-auth.js";
import { hasText } from "#lib/utils/has-text.js";
import {
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNAUTHORIZED,
} from "#lib/utils/http-status.js";
import { isRecord } from "#lib/utils/record.js";
import { SECONDS_PER_DAY } from "#lib/utils/units.js";

import type { RequestHandler } from "./$types";

const REPO_OWNER = "mrh-is";
const REPO_NAME = "mistria-fyi";
const GITHUB_API = "https://api.github.com";
const MAX_MESSAGE_LENGTH = 5000;
const MAX_SHORT_STRING = 50;
const MAX_EMAIL_LENGTH = 254;
const MAX_ELEMENT_STRING_LENGTH = 200;
const MAX_ENTITY_ID_LENGTH = 100;
const MAX_EXTRA_KEYS = 10;
const MAX_SAVE_DATA_BYTES = 51_200;
const MAX_PAYLOAD_BYTES = 102_400;
/** GitHub counts characters; bytes are the stricter measure, & stay safe if that ever changes. */
const MAX_ISSUE_BODY_BYTES = 65_536;
const MAX_GITHUB_ERROR_LOG_LENGTH = 200;
const GITHUB_TIMEOUT_MS = 10_000;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** How long a reply address stays in KV. The privacy page states this period, so change both. */
const EMAIL_RETENTION_DAYS = 90;
const EMAIL_RETENTION_SECONDS = EMAIL_RETENTION_DAYS * SECONDS_PER_DAY;
/** The longest title GitHub accepts. */
const MAX_ISSUE_TITLE_LENGTH = 256;
/** How much of a message becomes the title when nothing was selected. */
const MESSAGE_TITLE_LENGTH = 80;
const TURNSTILE_TIMEOUT_MS = 5000;

interface FeedbackPayload {
  appVersion: string;
  email?: string;
  gameDataVersion: string;
  message: string;
  saveData?: Record<string, unknown>;
  selectedElement?: ReportTarget;
  syncLog?: SyncLog;
}

interface GitHubFailureDiagnostics {
  acceptedPermissions: null | string;
  message?: string;
  requestId: null | string;
  status: number;
}

const GITHUB_APP_VARIABLES = [
  "GITHUB_APP_ID",
  "GITHUB_APP_INSTALLATION_ID",
  "GITHUB_APP_PRIVATE_KEY",
] as const;

const GITHUB_UNAVAILABLE_MESSAGE =
  "Feedback service temporarily unavailable. Please try again later or copy your message.";

const fitsIssueBody = (body: string): boolean =>
  new TextEncoder().encode(body).byteLength <= MAX_ISSUE_BODY_BYTES;

/**
 * Pretty-prints attachments when they fit GitHub's body limit, or compacts them when they don't.
 * Past that, the sync log gives up its oldest events: a report is worth more than its whole log.
 */
const buildIssueBody = (payload: FeedbackPayload): string => {
  const pretty = composeIssueBody(payload, 2);
  if (fitsIssueBody(pretty)) {
    return pretty;
  }
  let body = composeIssueBody(payload);
  const events = payload.syncLog?.events ?? [];
  for (let omitted = 1; omitted <= events.length && !fitsIssueBody(body); omitted++) {
    const syncLog = payload.syncLog && { ...payload.syncLog, events: events.slice(omitted) };
    body = composeIssueBody({ ...payload, syncLog }, undefined, omitted);
  }
  return body;
};

const jsonBlock = (value: unknown, indent?: number): string[] => [
  "```json",
  JSON.stringify(value, undefined, indent),
  "```",
];

const saveDataSection = (
  saveData: Record<string, unknown> | undefined,
  indent?: number,
): string[] =>
  saveData
    ? [
        "",
        "<details>",
        "<summary>Save data (user-provided progress snapshot)</summary>",
        "",
        "\u{26A0}\u{FE0F} This data was voluntarily attached by the reporter.",
        "",
        ...jsonBlock(saveData, indent),
        "",
        "</details>",
      ]
    : [];

const syncLogSection = (
  syncLog: SyncLog | undefined,
  omittedEvents: number,
  indent?: number,
): string[] =>
  syncLog
    ? [
        "",
        "<details>",
        "<summary>Sync log (names & credentials excluded)</summary>",
        "",
        ...(omittedEvents > 0
          ? [`Older events left out to fit the issue: ${String(omittedEvents)}`, ""]
          : []),
        ...jsonBlock(syncLog, indent),
        "",
        "</details>",
      ]
    : [];

const selectedElementSection = (element: ReportTarget | undefined): string[] => {
  if (!element) {
    return [];
  }
  const { category, displayName, entityId, extra = {}, page } = element;
  return [
    "",
    "**Selected element**",
    `- **Category:** ${formatBodyValue(category)}`,
    `- **Name:** ${formatBodyValue(displayName)}`,
    ...(hasText(entityId) ? [`- **ID:** ${formatBodyValue(entityId)}`] : []),
    `- **Page:** ${formatBodyValue(page)}`,
    ...Object.entries(extra).map(
      ([key, value]) => `- **${formatBodyValue(key)}:** ${formatBodyValue(String(value))}`,
    ),
  ];
};

const composeIssueBody = (payload: FeedbackPayload, indent?: number, omittedEvents = 0): string =>
  [
    escapeMentions(payload.message),
    "",
    "---",
    "",
    `**App version:** ${payload.appVersion}`,
    `**Game data version:** ${payload.gameDataVersion}`,
    ...(hasText(payload.email) ? ["", "\u{1F4E7} Contact email provided"] : []),
    ...saveDataSection(payload.saveData, indent),
    ...syncLogSection(payload.syncLog, omittedEvents, indent),
    ...selectedElementSection(payload.selectedElement),
    "",
    "*Submitted via in-app feedback*",
  ].join("\n");

const deriveTitle = (payload: FeedbackPayload): string => {
  if (payload.selectedElement) {
    const title = `[Feedback] ${sanitizeTitlePart(payload.selectedElement.category)}: ${sanitizeTitlePart(payload.selectedElement.displayName)}`;
    return truncateTitle(title, MAX_ISSUE_TITLE_LENGTH);
  }

  // eslint-disable-next-line no-control-regex -- stripping control characters from user input for issue title
  const sanitized = payload.message.replaceAll(/[\n\r\u0000-\u001F]/gu, " ").trim();
  if (sanitized.length <= MESSAGE_TITLE_LENGTH) {
    return `[Feedback] ${sanitized}`;
  }
  const truncated = sanitized.slice(0, MESSAGE_TITLE_LENGTH).replace(/\s+\S*$/u, "");
  return `[Feedback] ${truncated}…`;
};

const escapeMarkdown = (value: string): string =>
  value.replaceAll(/[*_`<>[\]\\|~#@]/gu, String.raw`\$&`);

/**
 * Backslash-escapes `@` so user-written text can't @-mention (and notify) GitHub users or teams.
 * The rest of the message stays Markdown, since reporters format it on purpose.
 */
const escapeMentions = (value: string): string => value.replaceAll("@", String.raw`\@`);

const formatBodyValue = (value: string): string =>
  escapeMarkdown(value.replaceAll(/[\r\n]+/gu, " ").trim());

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

const sanitizeTitlePart = (value: string): string =>
  // eslint-disable-next-line no-control-regex -- stripping control characters from user input for issue title
  value.replaceAll(/[\n\r\u0000-\u001F]/gu, " ").trim();

const truncateTitle = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }
  const truncated = value
    .slice(0, maxLength - 1)
    .replace(/\s+\S*$/u, "")
    .trimEnd();
  return `${truncated}…`;
};

const validateElementString = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > MAX_ELEMENT_STRING_LENGTH
  ) {
    httpError(HTTP_BAD_REQUEST, "Invalid selected element");
  }
  return value;
};

const validateText = (value: unknown, label: string, maxLength: number): string => {
  if (typeof value !== "string" || value.length === 0) {
    httpError(HTTP_BAD_REQUEST, `${label} is required`);
  }
  if (value.length > maxLength) {
    httpError(HTTP_BAD_REQUEST, `${label} too long`);
  }
  return value;
};

const validateMessage = (value: unknown): string => {
  if (typeof value === "string" && value.trim().length === 0) {
    httpError(HTTP_BAD_REQUEST, "Message is required");
  }
  return validateText(value, "Message", MAX_MESSAGE_LENGTH).trim();
};

const validateEmail = (value: unknown): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    httpError(HTTP_BAD_REQUEST, "Invalid email");
  }
  if (value.length > MAX_EMAIL_LENGTH) {
    httpError(HTTP_BAD_REQUEST, "Email too long");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value)) {
    httpError(HTTP_BAD_REQUEST, "Invalid email format");
  }
  return value;
};

const validateSyncLog = (value: unknown): SyncLog | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const parsed = safeParse(SyncLogSchema, value);
  if (!parsed.success) {
    httpError(HTTP_BAD_REQUEST, "Invalid sync log");
  }
  return parsed.output;
};

const assertSaveDataFits = (saveData: Record<string, unknown>): void => {
  if (new TextEncoder().encode(JSON.stringify(saveData)).byteLength > MAX_SAVE_DATA_BYTES) {
    httpError(HTTP_BAD_REQUEST, "Save data too large");
  }
};

const validateSaveData = (value: unknown): Record<string, unknown> | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isRecord(value)) {
    httpError(HTTP_BAD_REQUEST, "Invalid save data");
  }
  assertSaveDataFits(value);
  const attachment = progressAttachment(value);
  // Older clients send numbers; replacing short values with markers can enlarge the attachment.
  assertSaveDataFits(attachment);
  return attachment;
};

const validatePayload = (body: unknown): FeedbackPayload => {
  if (!isRecord(body)) {
    httpError(HTTP_BAD_REQUEST, "Invalid request body");
  }
  const message = validateMessage(body.message);
  const appVersion = validateText(body.appVersion, "App version", MAX_SHORT_STRING);
  const gameDataVersion = validateText(body.gameDataVersion, "Game data version", MAX_SHORT_STRING);
  const email = validateEmail(body.email);
  const syncLog = validateSyncLog(body.syncLog);
  return {
    appVersion,
    email,
    gameDataVersion,
    message,
    saveData: validateSaveData(body.saveData),
    selectedElement: validateSelectedElement(body.selectedElement),
    syncLog,
  };
};

const SELECTED_ELEMENT_KEYS = new Set(["category", "displayName", "entityId", "extra", "page"]);

const isEntityId = (value: unknown): value is string | undefined =>
  value === undefined || (typeof value === "string" && value.length <= MAX_ENTITY_ID_LENGTH);

const isExtraEntry = (entry: [string, unknown]): entry is [string, number | string] => {
  const [key, value] = entry;
  return (
    key.length <= MAX_ELEMENT_STRING_LENGTH &&
    (typeof value === "string"
      ? value.length <= MAX_ELEMENT_STRING_LENGTH
      : typeof value === "number" && Number.isFinite(value))
  );
};

const validateExtra = (value: unknown): Record<string, number | string> | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const entries = isRecord(value) ? Object.entries(value) : undefined;
  if (
    !entries ||
    entries.length > MAX_EXTRA_KEYS ||
    !entries.every((entry) => isExtraEntry(entry))
  ) {
    httpError(HTTP_BAD_REQUEST, "Invalid selected element");
  }
  return Object.fromEntries(entries);
};

const validateSelectedElement = (value: unknown): ReportTarget | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isRecord(value) || Object.keys(value).some((key) => !SELECTED_ELEMENT_KEYS.has(key))) {
    httpError(HTTP_BAD_REQUEST, "Invalid selected element");
  }
  const category = validateElementString(value.category);
  const { entityId } = value;
  if (!isReportCategory(category) || !isEntityId(entityId)) {
    httpError(HTTP_BAD_REQUEST, "Invalid selected element");
  }
  return {
    category,
    displayName: validateElementString(value.displayName),
    entityId,
    extra: validateExtra(value.extra),
    page: validateElementString(value.page),
  };
};

/** Runs a request with a signal that aborts it after `timeoutMs`. */
const withTimeout = async <Result>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
};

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

const readJsonBody = async (request: Request): Promise<unknown> => {
  if (request.headers.get("content-type")?.includes("application/json") !== true) {
    httpError(HTTP_BAD_REQUEST, "Content-Type must be application/json");
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
    httpError(HTTP_BAD_REQUEST, "Request body too large");
  }
  const text = await readBodyWithLimit(request, MAX_PAYLOAD_BYTES);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    httpError(HTTP_BAD_REQUEST, "Invalid JSON");
  }
};

const requireTurnstileToken = (body: unknown): string => {
  const token = isRecord(body) ? body.turnstileToken : undefined;
  if (typeof token !== "string" || token.length === 0) {
    httpError(HTTP_BAD_REQUEST, "Verification token is required");
  }
  return token;
};

interface CreatedIssue {
  issueNumber: number;
  issueUrl: string;
}

const postIssue = async (
  issue: { body: string; title: string },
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

const cancelQuietly = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> => {
  try {
    await reader.cancel();
  } catch {
    // The body is already being rejected; a failed cancel changes nothing.
  }
};

const concatChunks = (chunks: Uint8Array[]): Uint8Array => {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
};

const readChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array[]> => {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  // oxlint-disable-next-line no-await-in-loop -- stream chunks must be read in order to enforce the size limit
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    totalBytes += chunk.value.byteLength;
    if (totalBytes > maxBytes) {
      void cancelQuietly(reader);
      httpError(HTTP_BAD_REQUEST, "Request body too large");
    }
    chunks.push(chunk.value);
  }
  return chunks;
};

const readBodyWithLimit = async (request: Request, maxBytes: number): Promise<string> => {
  const reader = request.body?.getReader();
  if (!reader) {
    httpError(HTTP_BAD_REQUEST, "Request body is required");
  }
  const chunks = await readChunks(reader, maxBytes);
  return new TextDecoder().decode(chunks.length === 1 ? chunks[0] : concatChunks(chunks));
};

export { OPTIONS, POST };
