import { FEEDBACK_PROGRESS_FIELDS } from "#lib/engine/progress-fields.js";
import { PROVENANCE_SOURCES } from "#lib/engine/provenance.js";
import type { Mutable } from "#lib/utils/mutable.js";

/** Leaves room for a 24 KiB sync log, the maximum message, & issue formatting. */
const MAX_PROGRESS_ATTACHMENT_BYTES = 32_768;

const PUBLIC_PROGRESS_KEYS = new Set<string>(
  [
    ...FEEDBACK_PROGRESS_FIELDS,
    "lastSavePlaytime",
    "lastSaveUnordered",
    "provenance",
    "resolutions",
  ].toSorted(),
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const byteSize = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Re-project summaries sent by this build; never echo arbitrary summary metadata. */
const projectSummary = (value: unknown, field: string): Record<string, unknown> | undefined => {
  if (!isRecord(value) || value.summarized !== true || !isCount(value.count)) {
    return undefined;
  }
  const summary: Record<string, unknown> = { count: value.count, summarized: true };
  if (field === "provenance" && isRecord(value.byField)) {
    const { byField } = value;
    summary.byField = Object.fromEntries(
      [...PUBLIC_PROGRESS_KEYS].flatMap((key) => {
        const counts = byField[key];
        if (!isRecord(counts)) {
          return [];
        }
        return [
          [
            key,
            Object.fromEntries(
              PROVENANCE_SOURCES.filter((source) => isCount(counts[source])).map((source) => [
                source,
                counts[source],
              ]),
            ),
          ],
        ];
      }),
    );
  }
  return summary;
};

const summarizeProvenance = (
  provenance: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const byField: Record<string, Partial<Record<(typeof PROVENANCE_SOURCES)[number], number>>> = {};
  const countProvenance = (key: string, fact: unknown): void => {
    const [field] = key.split("/");
    if (!PUBLIC_PROGRESS_KEYS.has(field) || !isRecord(fact)) {
      return;
    }
    const source = PROVENANCE_SOURCES.find((candidate) => candidate === fact.source);
    if (!source) {
      return;
    }
    const counts = byField[field] ?? {};
    byField[field] = counts;
    counts[source] = (counts[source] ?? 0) + 1;
  };
  for (const [key, fact] of Object.entries(provenance)) {
    countProvenance(key, fact);
  }
  return { byField, count: Object.keys(provenance).length, summarized: true };
};

const fitAttachment = (attachment: Mutable<Record<string, unknown>>): Record<string, unknown> => {
  if (byteSize(attachment) <= MAX_PROGRESS_ATTACHMENT_BYTES) {
    return attachment;
  }
  if (isRecord(attachment.provenance) && attachment.provenance.summarized !== true) {
    attachment.provenance = summarizeProvenance(attachment.provenance);
  }
  const collections = Object.entries(attachment)
    .filter(
      (entry): entry is [string, object] =>
        Array.isArray(entry[1]) || (isRecord(entry[1]) && entry[1].summarized !== true),
    )
    .toSorted((left, right) => byteSize(right[1]) - byteSize(left[1]));
  for (const [field, value] of collections) {
    if (byteSize(attachment) <= MAX_PROGRESS_ATTACHMENT_BYTES) {
      break;
    }
    attachment[field] = { count: Object.keys(value).length, summarized: true };
  }
  return attachment;
};

/** A provenance fact without its playtime, which could identify a player's save. */
const publicProvenance = (fact: unknown): object =>
  isRecord(fact)
    ? Object.fromEntries(
        ["source", "obtainedSource", "playtime"]
          .filter((field) => Object.hasOwn(fact, field))
          .map((field) => [field, field === "playtime" ? "[redacted]" : fact[field]]),
      )
    : {};

const publicResolution = (fact: unknown): object =>
  isRecord(fact) && Object.hasOwn(fact, "saveValue") ? { saveValue: fact.saveValue } : {};

/** The field's summary, or each of its facts redacted. Data of any other shape becomes empty. */
const redactFacts = (
  field: string,
  facts: unknown,
  redact: (fact: unknown) => object,
): Record<string, unknown> => {
  const summary = projectSummary(facts, field);
  if (summary) {
    return summary;
  }
  return isRecord(facts)
    ? Object.fromEntries(Object.entries(facts).map(([key, fact]) => [key, redact(fact)]))
    : {};
};

/** What a field may show publicly. */
const publicValue = (field: string, value: unknown): unknown => {
  if (field === "lastSavePlaytime") {
    return "[redacted]";
  }
  if (field === "provenance") {
    return redactFacts(field, value, publicProvenance);
  }
  if (field === "resolutions") {
    return redactFacts(field, value, publicResolution);
  }
  return projectSummary(value, field) ?? value;
};

/**
 * Closed public projection, shared by the preview, submission, & API. A newer build's backup may
 * contain unclassified fields; none become public by default. See “Diagnostics” in sync.md.
 */
const progressAttachment = (progress: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  fitAttachment(
    Object.fromEntries(
      [...PUBLIC_PROGRESS_KEYS]
        .filter((field) => Object.hasOwn(progress, field))
        .map((field) => [field, publicValue(field, progress[field])]),
    ),
  );

export { MAX_PROGRESS_ATTACHMENT_BYTES, progressAttachment };
