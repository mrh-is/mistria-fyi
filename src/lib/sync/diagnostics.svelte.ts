/**
 * A tab's bounded, memory-only public diagnostics. Project the useful facts at collection time:
 * never put saves, filenames, names, receipts, question IDs, fact values, or credentials in events.
 * A separate bounded private comparison context rechecks IDs as more names become known.
 */
import { isDiagnosticIdSource } from "#lib/engine/diagnostic-id-sources.js";
import type { SyncDifference } from "#lib/engine/sync-apply.js";
import {
  MAX_SYNC_EVENTS,
  MAX_SYNC_LOG_BYTES,
  MAX_UNKNOWN_IDS,
} from "#lib/feedback/sync-log-schema.js";
import type { SyncLog, SyncLogEvent } from "#lib/feedback/sync-log-schema.js";
import { recordEntries } from "#lib/utils/record.js";
import { HEX_RADIX } from "#lib/utils/units.js";

import { createDiagnosticRedaction } from "./diagnostic-redaction.js";
import type { PrivateValues } from "./diagnostic-redaction.js";
import { FOLLOW_PROTOCOL_VERSION, isFollowKey, mailboxIdFor } from "./follow.js";
import type { SyncApplyOutcome } from "./lane-state.js";
import type { ReadSave } from "./read-save.js";

/** Kept free for the log's metadata. */
const METADATA_RESERVE_BYTES = 1024;

interface SyncDiagnostics {
  record: (
    save: ReadSave,
    outcome: SyncApplyOutcome,
    privateValues: PrivateValues,
  ) => Promise<void>;
  snapshot: (appBuild: string, lane: SyncLog["lane"]) => SyncLog;
  status: (outcome: SyncLogEvent["outcome"]) => void;
}

const createSyncDiagnostics = (): SyncDiagnostics => {
  const redaction = createDiagnosticRedaction();
  // Replaced rather than mutated, so an open preview shows each new event.
  let events = $state.raw<{ event: SyncLogEvent; order: number }[]>([]);
  let nextOrder = 0;
  // A random, unexported salt prevents enumerating the game's small farm-number space. It is
  // created lazily so server rendering has no per-player state.
  let salt: string | undefined;

  const redactEvent = (event: SyncLogEvent): SyncLogEvent => ({
    ...event,
    unknownFields: event.unknownFields.map(({ field, ids }) => ({
      field,
      ids: ids.map((id) => redaction.id(id)).filter((id, index, all) => all.indexOf(id) === index),
    })),
  });

  const recheckEvents = (): void => {
    retain(events.map(({ event, order }) => ({ event: redactEvent(event), order })));
  };

  const add = (event: SyncLogEvent, order = nextOrder++): void => {
    // Recheck here too: another record can reveal a name while this event's hashing is pending.
    retain(
      [...events, { event: redactEvent(event), order }].toSorted(
        (left, right) => left.order - right.order,
      ),
    );
  };

  const retain = (next: typeof events): void => {
    // Measure UTF-8 bytes rather than string length.
    while (
      next.length > MAX_SYNC_EVENTS ||
      new TextEncoder().encode(JSON.stringify(next)).byteLength >
        MAX_SYNC_LOG_BYTES - METADATA_RESERVE_BYTES
    ) {
      next.shift();
    }
    events = next;
  };

  return {
    async record(
      save: ReadSave,
      outcome: SyncApplyOutcome,
      { credentials, farmNames, farmNumbers, playerNames }: PrivateValues,
    ): Promise<void> {
      const order = nextOrder++;
      try {
        const { saveNumber } = save.metadata.identity;
        redaction.remember({
          credentials,
          farmNames: [...save.names.farm, ...farmNames],
          farmNumbers: [saveNumber, ...farmNumbers],
          playerNames: [...save.names.player, ...playerNames],
        });
        // Update an already-open preview before yielding for any crypto work.
        recheckEvents();
        const mailboxes = await Promise.all(
          credentials
            .filter((value): value is string => typeof value === "string")
            .filter((value) => isFollowKey(value))
            .map((key) => mailboxIdFor(key)),
        );
        redaction.remember({ credentials: mailboxes });
        recheckEvents();
        const unknownFields: SyncLogEvent["unknownFields"] = [];
        let remainingIds = 100;
        const fields = { ...save.extraction.fields, ...save.extraction.identity };
        const incompleteFields = recordEntries(fields).filter(
          ([, extracted]) => extracted.completeness === "unknown",
        );
        for (const [field, extracted] of incompleteFields) {
          const ids = extracted.diagnostics
            .flatMap((diagnostic) =>
              diagnostic.code === "unknown-id"
                ? [
                    isDiagnosticIdSource(diagnostic.path)
                      ? redaction.id(diagnostic.id)
                      : "[redacted]",
                  ]
                : [],
            )
            .filter((id, index, all) => all.indexOf(id) === index)
            .slice(0, Math.min(MAX_UNKNOWN_IDS, remainingIds));
          remainingIds -= ids.length;
          unknownFields.push({
            field,
            ids,
          });
        }
        let differences: SyncDifference[] = [];
        if (outcome.kind === "applied") {
          ({ differences } = outcome.result);
        } else if (outcome.kind === "ask") {
          differences = outcome.questions.flatMap((question) =>
            question.kind === "facts" ? question.differences : [],
          );
        }
        const policies: SyncLogEvent["policies"] = [];
        for (const { field, policy } of differences) {
          const existing = policies.find(
            (entry) => entry.field === field && entry.policy === policy,
          );
          if (existing) {
            existing.count++;
          } else {
            policies.push({ count: 1, field, policy });
          }
        }
        let farmHash: null | string = null;
        if (saveNumber !== null) {
          salt ??= crypto.randomUUID();
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(`${salt}:${saveNumber}`),
          );
          farmHash = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(HEX_RADIX).padStart(2, "0"),
          ).join("");
        }
        add(
          {
            farmHash,
            gameVersion: save.gameVersion,
            outcome: outcome.kind,
            policies,
            unknownFields,
          },
          order,
        );
      } catch {
        // Diagnostics must never prevent applying a save or reporting feedback.
      }
    },
    snapshot(appBuild: string, lane: SyncLog["lane"]): SyncLog {
      return {
        appBuild,
        events: structuredClone(events.map(({ event }) => event)),
        lane,
        protocolVersion: FOLLOW_PROTOCOL_VERSION,
      };
    },
    status(outcome: SyncLogEvent["outcome"]): void {
      add({
        farmHash: null,
        gameVersion: null,
        outcome,
        policies: [],
        unknownFields: [],
      });
    },
  };
};

const syncDiagnostics = createSyncDiagnostics();

export type { PrivateValues } from "./diagnostic-redaction.js";
export { createSyncDiagnostics, syncDiagnostics };
