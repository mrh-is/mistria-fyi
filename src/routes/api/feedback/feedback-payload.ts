import { error as httpError } from "@sveltejs/kit";
import { safeParse } from "valibot";

import { progressAttachment } from "#lib/feedback/progress-attachment.js";
import type { SyncLog } from "#lib/feedback/sync-log-schema.js";
import { SyncLogSchema } from "#lib/feedback/sync-log-schema.js";
import type { ReportTarget } from "#lib/feedback/types.js";
import { isReportCategory } from "#lib/feedback/types.js";
import { HTTP_BAD_REQUEST } from "#lib/utils/http-status.js";
import { isRecord } from "#lib/utils/record.js";

const MAX_MESSAGE_LENGTH = 5000;

const MAX_SHORT_STRING = 50;

const MAX_EMAIL_LENGTH = 254;

const MAX_ELEMENT_STRING_LENGTH = 200;

const MAX_ENTITY_ID_LENGTH = 100;

const MAX_EXTRA_KEYS = 10;

const MAX_SAVE_DATA_BYTES = 51_200;

interface FeedbackPayload {
  readonly appVersion: string;
  readonly email?: string;
  readonly gameDataVersion: string;
  readonly message: string;
  readonly saveData?: Readonly<Record<string, unknown>>;
  readonly selectedElement?: ReportTarget;
  readonly syncLog?: SyncLog;
}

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

const assertSaveDataFits = (saveData: Readonly<Record<string, unknown>>): void => {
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

const isExtraEntry = (entry: readonly [string, unknown]): entry is [string, number | string] => {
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

export { validatePayload };
export type { FeedbackPayload };
