import type { SyncLog } from "#lib/feedback/sync-log-schema.js";
import type { ReportTarget } from "#lib/feedback/types.js";
import { hasText } from "#lib/utils/has-text.js";

import type { FeedbackPayload } from "./feedback-payload.js";

/** GitHub counts characters; bytes are the stricter measure, & stay safe if that ever changes. */
const MAX_ISSUE_BODY_BYTES = 65_536;

/** The longest title GitHub accepts. */
const MAX_ISSUE_TITLE_LENGTH = 256;

/** How much of a message becomes the title when nothing was selected. */
const MESSAGE_TITLE_LENGTH = 80;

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

export { buildIssueBody, deriveTitle, fitsIssueBody };
