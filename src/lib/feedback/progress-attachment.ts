import { FEEDBACK_PROGRESS_FIELDS } from "#lib/engine/progress-fields.js";
import { PROVENANCE_SOURCES } from "#lib/engine/provenance.js";

/** Leaves room for a 24 KiB sync log, the maximum message, & issue formatting. */
const MAX_PROGRESS_ATTACHMENT_BYTES = 32 * 1024;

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

const summarizeProvenance = (provenance: Record<string, unknown>): Record<string, unknown> => {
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

const fitAttachment = (attachment: Record<string, unknown>): Record<string, unknown> => {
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

/**
 * Closed public projection, shared by the preview, submission, & API. A newer build's backup may
 * contain unclassified fields; none become public by default. See “Diagnostics” in sync.md.
 */
const progressAttachment = (progress: Record<string, unknown>): Record<string, unknown> => {
  const { provenance, resolutions } = progress;
  const redacted = Object.fromEntries(
    [...PUBLIC_PROGRESS_KEYS]
      .filter((key) => Object.hasOwn(progress, key))
      .map((key) => [key, progress[key]]),
  );
  if (Object.hasOwn(progress, "lastSavePlaytime")) {
    redacted.lastSavePlaytime = "[redacted]";
  }
  const provenanceSummary = projectSummary(provenance, "provenance");
  if (provenanceSummary) {
    redacted.provenance = provenanceSummary;
  } else if (isRecord(provenance)) {
    redacted.provenance = Object.fromEntries(
      Object.entries(provenance).map(([key, fact]) => {
        if (!isRecord(fact)) {
          return [key, {}];
        }
        return [
          key,
          Object.fromEntries(
            ["source", "obtainedSource", "playtime"]
              .filter((field) => Object.hasOwn(fact, field))
              .map((field) => [field, field === "playtime" ? "[redacted]" : fact[field]]),
          ),
        ];
      }),
    );
  } else if (Object.hasOwn(progress, "provenance")) {
    redacted.provenance = {};
  }
  const resolutionsSummary = projectSummary(resolutions, "resolutions");
  if (resolutionsSummary) {
    redacted.resolutions = resolutionsSummary;
  } else if (isRecord(resolutions)) {
    redacted.resolutions = Object.fromEntries(
      Object.entries(resolutions).map(([key, fact]) => [
        key,
        isRecord(fact) && Object.hasOwn(fact, "saveValue") ? { saveValue: fact.saveValue } : {},
      ]),
    );
  } else if (Object.hasOwn(progress, "resolutions")) {
    redacted.resolutions = {};
  }
  for (const [field, value] of Object.entries(redacted)) {
    const summary = projectSummary(value, field);
    if (summary) {
      redacted[field] = summary;
    }
  }
  return fitAttachment(redacted);
};

export { MAX_PROGRESS_ATTACHMENT_BYTES, progressAttachment };
