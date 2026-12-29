import {
  array,
  check,
  integer,
  maxLength,
  minLength,
  minValue,
  nullable,
  number,
  picklist,
  pipe,
  regex,
  strictObject,
  string,
} from "valibot";
import type { InferOutput } from "valibot";

import { FEEDBACK_PROGRESS_FIELDS } from "#lib/engine/progress-fields.js";

/** Deliberately closed: neither save paths nor arbitrary object keys belong in public feedback. */
const FieldSchema = picklist([...FEEDBACK_PROGRESS_FIELDS, "creationVersion", "playtime"] as const);
const PolicySchema = picklist([
  "apply-and-tell",
  "apply-silently",
  "ask-first",
  "keep-local-and-tell",
]);
const OutcomeSchema = picklist([
  "applied",
  "ask",
  "skipped",
  "stale",
  "blocked",
  "switch-failed",
  "write-failed",
  "idle",
  "asking",
  "paused",
  "retired",
  "unreachable",
  "unreadable",
  "up-to-date",
  "update-computer",
  "update-here",
  "waiting",
  // The courier's uploads, on the gaming computer.
  "code-renewed",
  "uploaded",
  "upload-paused",
  "upload-rate-limited",
  "upload-refused",
  "upload-too-large",
  "upload-unreachable",
  "upload-update-needed",
]);

const MAX_SYNC_EVENTS = 20;
/** Leaves room for the message & an independently attached progress snapshot. */
const MAX_SYNC_LOG_BYTES = 24_576;
const MAX_VERSION_LENGTH = 50;
const MAX_UNKNOWN_IDS = 20;
const CountSchema = pipe(number(), integer(), minValue(0));

/** Also checked at the server boundary; extra keys are rejected rather than echoed into GitHub. */
const SyncLogSchema = pipe(
  strictObject({
    appBuild: pipe(string(), minLength(1), maxLength(MAX_VERSION_LENGTH)),
    events: pipe(
      array(
        strictObject({
          farmHash: nullable(pipe(string(), regex(/^[a-f0-9]{64}$/u))),
          gameVersion: nullable(
            pipe(string(), regex(/^\d+\.\d+\.\d+$/u), maxLength(MAX_VERSION_LENGTH)),
          ),
          outcome: OutcomeSchema,
          policies: pipe(
            array(
              strictObject({
                count: CountSchema,
                field: FieldSchema,
                policy: PolicySchema,
              }),
            ),
            maxLength(FEEDBACK_PROGRESS_FIELDS.length * PolicySchema.options.length),
          ),
          unknownFields: pipe(
            array(
              strictObject({
                field: FieldSchema,
                ids: pipe(
                  array(pipe(string(), regex(/^[\w.:[\]-]{1,100}$/u))),
                  maxLength(MAX_UNKNOWN_IDS),
                ),
              }),
            ),
            maxLength(FieldSchema.options.length),
          ),
        }),
      ),
      maxLength(MAX_SYNC_EVENTS),
    ),
    lane: picklist(["manual", "computer", "following"]),
    protocolVersion: CountSchema,
  }),
  check((log) => new TextEncoder().encode(JSON.stringify(log)).byteLength <= MAX_SYNC_LOG_BYTES),
);

type SyncLog = InferOutput<typeof SyncLogSchema>;
type SyncLogEvent = SyncLog["events"][number];

export { MAX_SYNC_EVENTS, MAX_SYNC_LOG_BYTES, MAX_UNKNOWN_IDS, SyncLogSchema };
export type { SyncLog, SyncLogEvent };
