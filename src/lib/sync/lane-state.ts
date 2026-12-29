import {
  array,
  fallback,
  finite,
  literal,
  looseObject,
  minValue,
  number,
  object,
  optional,
  picklist,
  pipe,
  regex,
  safeInteger,
  string,
  unknown,
  variant,
} from "valibot";
import type { InferOutput } from "valibot";

import type { GameDate } from "#lib/engine/game-calendar.js";
import type { SaveExtraction } from "#lib/engine/import-save/extraction.js";
import type { SyncReceipt } from "#lib/engine/sync-apply.js";
import type { SyncAnswers, SyncQuestion, SyncResult } from "#lib/engine/sync-apply/contract.js";
import type { SaveDay } from "#lib/engine/world-state.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

const FiniteNumberSchema = pipe(number(), finite());

/** A time, or the gap between two, in milliseconds. */
const TimestampSchema = pipe(FiniteNumberSchema, minValue(0));

const SyncSecretSchema = pipe(string(), regex(/^[\w-]{43}$/u));

const SharedCodeSchema = object({ key: SyncSecretSchema, token: SyncSecretSchema });

const MailboxIdSchema = pipe(string(), regex(/^[\w-]{22}$/u));

/** A whole number from one: a counter, or a day or year in the game. */
const OrdinalSchema = pipe(number(), safeInteger(), minValue(1));

/**
 * The device's sync lane (`docs/sync.md` § Following). Tracking by hand, the default, has none. The
 * computer lane holds the code it shares, once its mailbox exists; a following lane, the key it
 * follows.
 */
const SyncLaneSchema = variant("kind", [
  object({ code: optional(SharedCodeSchema), kind: literal("computer") }),
  object({ key: SyncSecretSchema, kind: literal("following") }),
]);
type SyncLane = InferOutput<typeof SyncLaneSchema>;

/** A code waiting for the relay to confirm its retirement: its mailbox & write token. */
const PendingRetireSchema = object({
  mailboxId: MailboxIdSchema,
  token: SyncSecretSchema,
});

const PendingRetiresSchema = array(PendingRetireSchema);

/** What this device last applied; see `receiptCovers` in `sync-apply.ts`. */
const SyncReceiptSchema = object({
  counter: optional(OrdinalSchema),
  hash: SyncSecretSchema,
  mailboxId: optional(MailboxIdSchema),
});

const GameDateSchema = object({
  day: OrdinalSchema,
  season: picklist(SEASONS),
  year: OrdinalSchema,
});

/** The last save file's time & date, & the gaps learned between saves; see `sync-freshness.ts`. */
const SyncFreshnessSchema = object({
  gameDate: optional(GameDateSchema),
  gaps: array(TimestampSchema),
  modified: TimestampSchema,
});

/**
 * How this device tracks (`docs/app-architecture.md` § Tracking lanes): by hand, or by syncing a
 * save file. Nothing is recorded by hand until a lane is chosen. A device with a sync lane is on
 * the sync lane whatever this says.
 */
const TRACKING_LANES = ["manual", "sync"] as const;
const TrackingLaneSchema = picklist(TRACKING_LANES);
type TrackingLane = (typeof TRACKING_LANES)[number];

const FactCountSchema = pipe(number(), safeInteger(), minValue(0));

const InstallReminderSchema = object({
  dismissed: optional(literal(true)),
  fingerprint: optional(string()),
  shownAt: optional(TimestampSchema),
});

/**
 * The reminders this device has shown; see `tracking-reminders.ts`. `install` is the home-screen
 * nudge: when it last showed & a fingerprint of progress then, or `dismissed` once the player says
 * they've installed the app. `backupFacts` is how many facts progress held when a backup was last
 * suggested or downloaded.
 */
const TrackingRemindersSchema = object({
  backupFacts: fallback(optional(FactCountSchema), undefined),
  install: fallback(optional(InstallReminderSchema), undefined),
  // Keep the old field readable so opening unchanged progress doesn't rewrite it.
  lastOpenedAt: fallback(optional(TimestampSchema), undefined),
});
type TrackingReminders = InferOutput<typeof TrackingRemindersSchema>;

/**
 * This device's own data under the progress key, which never leaves it: exports leave it out and
 * a restore keeps this device's. Its slots: `syncReceipt` (what this device last applied),
 * `syncFreshness` (when the last save came), `farmSwitchBackup` (progress saved before switching
 * farms), `syncLane` (the lane & its key), `syncPendingRetires` (codes still to retire),
 * `trackingLane` (by hand or by sync, since version 9), & `reminders` (the data-loss reminders
 * shown). The backup is carried through as stored & read with the progress codec. A malformed
 * lane, retire list, receipt, freshness, or reminder record is dropped rather than quarantining
 * progress; losing a receipt only applies the latest save again.
 */
const DeviceLocalSchema = looseObject({
  farmSwitchBackup: optional(unknown()),
  reminders: fallback(optional(TrackingRemindersSchema), undefined),
  syncFreshness: fallback(optional(SyncFreshnessSchema), undefined),
  syncLane: fallback(optional(SyncLaneSchema), undefined),
  syncPendingRetires: fallback(optional(PendingRetiresSchema), undefined),
  syncReceipt: fallback(optional(SyncReceiptSchema), undefined),
  trackingLane: fallback(optional(TrackingLaneSchema), undefined),
});
type DeviceLocalState = InferOutput<typeof DeviceLocalSchema>;

/** A copy of the stored `local` section that a patch can change. */
const copyDeviceLocal = (stored: DeepReadonly<DeviceLocalState>): DeviceLocalState =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a structured clone is a new, mutable object; its type keeps the readonly modifiers
  structuredClone(stored) as DeviceLocalState;

/** A save file read for sync: the progress it records, its day, its farm, & its playtime. */
interface SyncedSave {
  completed: Partial<ProgressState>;
  day: SaveDay;
  metadata: SaveImportMetadata;
  playtime: number | undefined;
}

/** What an applied save leaves in `local`: its receipt & when it came. */
interface SyncApplyStamp {
  gameDate: GameDate | undefined;
  modified: number;
  receipt: SyncReceipt;
}

/** A save to apply through the single write path, with the answers given so far. */
interface SyncApplyRequest extends SyncApplyStamp {
  answers: SyncAnswers;
  day: SaveDay;
  extraction: SaveExtraction;
  metadata: SaveImportMetadata;
  /** The lane this save belongs to. Any other stored lane (stopped, or another code) refuses it. */
  wantsLane: (lane: DeepReadonly<SyncLane> | undefined) => boolean;
}

/** {@link SyncQuestion}s, & the one question the write itself asks before it replaces a backup. */
type SyncApplyQuestion =
  | { farmName: null | string; id: string; kind: "farm" }
  | { farmName: null | string; id: string; kind: "replace-backup"; savedAt: number }
  | Exclude<SyncQuestion, { kind: "farm" }>;

/**
 * What a sync apply did. Only `applied` wrote anything:
 *
 * - `ask`: nothing changes until these are answered.
 * - `blocked`: the store is quarantined or holds a newer build's data.
 * - `skipped`: the receipt already covers this save.
 * - `stale`: the stored lane no longer wants this save.
 * - `switch-failed`: another farm's save, whose backup couldn't be written, so no switch happened.
 * - `write-failed`: storage refused the write.
 */
type SyncApplyOutcome =
  | { kind: "applied"; result: SyncResult }
  | { kind: "ask"; questions: SyncApplyQuestion[] }
  | { kind: "blocked" | "skipped" | "stale" | "switch-failed" | "write-failed" };

/** The code a computer lane shares: its key & the write token only that device holds. */
type SharedCode = NonNullable<Extract<SyncLane, { kind: "computer" }>["code"]>;

/** A code waiting for the relay to confirm it's retired. */
type PendingRetire = NonNullable<DeviceLocalState["syncPendingRetires"]>[number];

export { copyDeviceLocal, DeviceLocalSchema, TRACKING_LANES };
export type {
  DeviceLocalState,
  PendingRetire,
  SharedCode,
  SyncApplyOutcome,
  SyncApplyQuestion,
  SyncApplyRequest,
  SyncApplyStamp,
  SyncedSave,
  SyncLane,
  TrackingLane,
  TrackingReminders,
};
