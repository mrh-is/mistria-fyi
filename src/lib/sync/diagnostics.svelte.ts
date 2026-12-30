/**
 * A tab's bounded, memory-only public diagnostics. Project the useful facts at collection time:
 * never put saves, filenames, names, receipts, question IDs, fact values, or credentials in events.
 * A separate bounded private comparison context rechecks IDs as more names become known.
 */
import { isDiagnosticIdSource } from "#lib/engine/diagnostic-id-sources.js";
import type { SyncDifference } from "#lib/engine/sync-apply/contract.js";
import {
  MAX_SYNC_EVENTS,
  MAX_SYNC_LOG_BYTES,
  MAX_UNKNOWN_IDS,
} from "#lib/feedback/sync-log-schema.js";
import type { SyncLog, SyncLogEvent } from "#lib/feedback/sync-log-schema.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";
import { HEX_RADIX } from "#lib/utils/units.js";

import { createDiagnosticRedaction } from "./diagnostic-redaction.js";
import type { PrivateValues } from "./diagnostic-redaction.js";
import { FOLLOW_PROTOCOL_VERSION } from "./follow.js";
import { isFollowKey } from "./follow/codes.js";
import { mailboxIdFor } from "./follow/keys.js";
import type { SyncApplyOutcome } from "./lane-state.js";
import type { ReadSave } from "./read-save.js";

/** Kept free for the log's metadata. */
const METADATA_RESERVE_BYTES = 1024;
/** How many unknown IDs one event lists, across all its fields. */
const MAX_EVENT_IDS = 100;

interface SyncDiagnostics {
  readonly record: (
    save: ReadSave,
    outcome: SyncApplyOutcome,
    privateValues: PrivateValues,
  ) => Promise<void>;
  readonly snapshot: (appBuild: string, lane: SyncLog["lane"]) => SyncLog;
  readonly status: (outcome: SyncLogEvent["outcome"]) => void;
}

type Redaction = ReturnType<typeof createDiagnosticRedaction>;

const isFirstOccurrence = (id: string, index: number, all: readonly string[]): boolean =>
  all.indexOf(id) === index;

interface EventLog {
  readonly add: (event: SyncLogEvent, order?: number) => void;
  /** The retained events, oldest first. */
  readonly events: readonly SyncLogEvent[];
  /** Redacts the retained events again, after a new name or credential is known. */
  readonly recheck: () => void;
  /** Holds an event's place in the log until its details are ready. */
  readonly reserve: () => number;
}

interface LogEntry {
  readonly event: SyncLogEvent;
  readonly order: number;
}

const createEventLog = (redaction: Redaction): EventLog => {
  // Replaced rather than mutated, so an open preview shows each new event.
  let entries = $state.raw<readonly LogEntry[]>([]);
  let nextOrder = 0;

  const redactEvent = (event: SyncLogEvent): SyncLogEvent => ({
    ...event,
    unknownFields: event.unknownFields.map(({ field, ids }) => ({
      field,
      ids: ids.map((id) => redaction.id(id)).filter((...args) => isFirstOccurrence(...args)),
    })),
  });

  const retain = (next: Mutable<LogEntry[]>): void => {
    // Measure UTF-8 bytes rather than string length.
    while (
      next.length > MAX_SYNC_EVENTS ||
      new TextEncoder().encode(JSON.stringify(next)).byteLength >
        MAX_SYNC_LOG_BYTES - METADATA_RESERVE_BYTES
    ) {
      next.shift();
    }
    entries = next;
  };

  return {
    add(event, order = nextOrder++) {
      // Recheck here too: another record can reveal a name while this event's hashing is pending.
      retain(
        [...entries, { event: redactEvent(event), order }].toSorted(
          (left, right) => left.order - right.order,
        ),
      );
    },
    get events() {
      return entries.map(({ event }) => event);
    },
    recheck() {
      retain(entries.map(({ event, order }) => ({ event: redactEvent(event), order })));
    },
    reserve: () => nextOrder++,
  };
};

type ExtractedField = ReadSave["extraction"]["fields"][keyof ReadSave["extraction"]["fields"]];

const unknownIds = (
  { diagnostics }: Pick<ExtractedField, "diagnostics">,
  redaction: Redaction,
): string[] =>
  diagnostics
    .flatMap((diagnostic) =>
      diagnostic.code === "unknown-id"
        ? [isDiagnosticIdSource(diagnostic.path) ? redaction.id(diagnostic.id) : "[redacted]"]
        : [],
    )
    .filter((...args) => isFirstOccurrence(...args));

const unknownFieldsOf = (
  { extraction }: ReadSave,
  redaction: Redaction,
): SyncLogEvent["unknownFields"] => {
  let remainingIds = MAX_EVENT_IDS;
  return recordEntries({ ...extraction.fields, ...extraction.identity })
    .filter(([, extracted]) => extracted.completeness === "unknown")
    .map(([field, extracted]) => {
      const ids = unknownIds(extracted, redaction).slice(
        0,
        Math.min(MAX_UNKNOWN_IDS, remainingIds),
      );
      remainingIds -= ids.length;
      return { field, ids };
    });
};

const differencesOf = (outcome: SyncApplyOutcome): readonly SyncDifference[] => {
  if (outcome.kind === "applied") {
    return outcome.result.differences;
  }
  return outcome.kind === "ask"
    ? outcome.questions.flatMap((question) =>
        question.kind === "facts" ? question.differences : [],
      )
    : [];
};

/** How many differences each policy settled, per field. */
const policiesOf = (outcome: SyncApplyOutcome): SyncLogEvent["policies"] => {
  const policies: Mutable<SyncLogEvent["policies"][number]>[] = [];
  for (const { field, policy } of differencesOf(outcome)) {
    const existing = policies.find((entry) => entry.field === field && entry.policy === policy);
    if (existing) {
      existing.count++;
    } else {
      policies.push({ count: 1, field, policy });
    }
  }
  return policies;
};

const describeSave = (
  save: ReadSave,
  outcome: SyncApplyOutcome,
  redaction: Redaction,
): Omit<SyncLogEvent, "farmHash"> => ({
  gameVersion: save.gameVersion,
  outcome: outcome.kind,
  policies: policiesOf(outcome),
  unknownFields: unknownFieldsOf(save, redaction),
});

const hashFarm = async (salt: string, saveNumber: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${salt}:${saveNumber}`),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(HEX_RADIX).padStart(2, "0"),
  ).join("");
};

const mailboxesFor = (credentials: PrivateValues["credentials"]): Promise<string[]> =>
  Promise.all(
    credentials
      .filter((value): value is string => typeof value === "string")
      .filter((value) => isFollowKey(value))
      .map((key) => mailboxIdFor(key)),
  );

const createFarmHash = () => {
  // A random, unexported salt prevents enumerating the game's small farm-number space. It is
  // created lazily so server rendering has no per-player state.
  let salt: string | undefined;
  return async ({ metadata }: ReadSave): Promise<null | string> => {
    const { saveNumber } = metadata.identity;
    if (saveNumber === null) {
      return null;
    }
    salt ??= crypto.randomUUID();
    return hashFarm(salt, saveNumber);
  };
};

const createSyncDiagnostics = (): SyncDiagnostics => {
  const redaction = createDiagnosticRedaction();
  const log = createEventLog(redaction);
  const farmHash = createFarmHash();

  const rememberPrivate = async (save: ReadSave, values: PrivateValues): Promise<void> => {
    redaction.remember({
      credentials: values.credentials,
      farmNames: [...save.names.farm, ...values.farmNames],
      farmNumbers: [save.metadata.identity.saveNumber, ...values.farmNumbers],
      playerNames: [...save.names.player, ...values.playerNames],
    });
    // Update an already-open preview before yielding for any crypto work.
    log.recheck();
    redaction.remember({ credentials: await mailboxesFor(values.credentials) });
    log.recheck();
  };

  return {
    async record(save, outcome, privateValues) {
      const order = log.reserve();
      try {
        await rememberPrivate(save, privateValues);
        const details = describeSave(save, outcome, redaction);
        log.add({ farmHash: await farmHash(save), ...details }, order);
      } catch {
        // Diagnostics must never prevent applying a save or reporting feedback.
      }
    },
    snapshot: (appBuild, lane) => ({
      appBuild,
      events: structuredClone(log.events),
      lane,
      protocolVersion: FOLLOW_PROTOCOL_VERSION,
    }),
    status(outcome) {
      log.add({ farmHash: null, gameVersion: null, outcome, policies: [], unknownFields: [] });
    },
  };
};

const syncDiagnostics = createSyncDiagnostics();

export type { PrivateValues } from "./diagnostic-redaction.js";
export { createSyncDiagnostics, syncDiagnostics };
