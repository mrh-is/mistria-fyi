import type { FarmIdentity } from "#lib/types/save-identity.js";
import type { ProgressState } from "#lib/types/user-progress.js";

import type { ExtractedProgressKey, SaveExtraction } from "../import-save/extraction.js";
import type { FactKind } from "../progress-fields.js";
import type { ProgressHistory, ProvenanceSource, progressFacts } from "../provenance.js";

/** What sync reads & writes. Plain data: pass a snapshot, never the store's reactive state. */
interface SyncState {
  /** The farm the progress belongs to, or `null` when it was never identified. */
  farm: FarmIdentity | null;
  history: ProgressHistory;
  progress: ProgressState;
}

/** One save to apply: its extraction & the farm it identifies (see `readSaveIdentity`). */
interface SyncBundle {
  extraction: SaveExtraction;
  farm: FarmIdentity;
}

/**
 * How one difference is settled. The two “tell” policies are reported to the player afterwards;
 * `ask-first` waits for an answer before anything it covers changes.
 */
type SyncPolicy = "apply-and-tell" | "apply-silently" | "ask-first" | "keep-local-and-tell";

/** `forward` when the save holds more progress than stored: a tick, a higher level, a later state. */
type SyncDirection = "backward" | "forward";

/**
 * Why a difference asks first:
 *
 * - `local-disagrees`: the stored fact can't be ordered against the save: it predates provenance
 *   (`unknown`), or it's a manual edit made before any save with a readable playtime was applied.
 * - `level-decrease`: the save would lower a level.
 * - `many-removals`: the bundle would remove more than a handful of facts, as a renamed game ID
 *   might.
 */
type AskReason = "level-decrease" | "local-disagrees" | "many-removals";

/** The fields sync compares. */
type SyncField = ExtractedProgressKey;

/** One fact on which stored progress & the save disagree. Values are `progressFacts` values. */
interface SyncDifference {
  /** Whether the save's value was written. */
  applied: boolean;
  direction: SyncDirection;
  field: SyncField;
  key: string;
  kind: FactKind;
  /** The stored value; `undefined` at the default (unticked, zero, `none`). */
  local: string | undefined;
  policy: SyncPolicy;
  /** The stored fact's provenance; `undefined` for a fact with no history. */
  provenance: ProvenanceSource | undefined;
  /** Why it asked first, when it did. */
  reason?: AskReason;
  /** The save's value; `undefined` when the save says it's at the default. */
  save: string | undefined;
}

/**
 * A question for the player. Its `id` names exactly what it would change, so a question whose
 * effect changes while it waits (progress edited meanwhile) gets a new `id` & is asked again.
 *
 * - `farm`: stored progress was never identified; is this the farm being tracked? Answer
 *   `same-farm` or `new-farm`.
 * - `older-save`: the save has less playtime than the last one applied (a manual save was loaded).
 *   Answer `accept` to roll back to it, or `keep`.
 * - `facts`: one field's differences for one {@link AskReason}, or the dependent household's
 *   differences with `field: "household"` & its strongest reason (`many-removals` takes precedence
 *   over `local-disagrees`). Answer `accept` to take the save's values, or `keep` to keep stored
 *   ones until the save reports something else.
 */
type SyncQuestion =
  | { id: string; kind: "farm" }
  | { id: string; kind: "older-save"; lastPlaytime: number; playtime: number }
  | FactsQuestion;

interface FactsQuestion {
  differences: SyncDifference[];
  /** `household` covers dependent facts across fields; each difference keeps its actual field. */
  field: "household" | SyncField;
  id: string;
  kind: "facts";
  reason: AskReason;
}

type SyncAnswer = "accept" | "keep" | "new-farm" | "same-farm";

/** Answers keyed by {@link SyncQuestion} `id`. An answer that doesn't fit its question is ignored. */
type SyncAnswers = Readonly<Record<string, SyncAnswer>>;

interface SyncResult {
  /** Every difference & how it was settled, for the notices & the sync log. */
  differences: SyncDifference[];
  /**
   * Set when the save is another farm's: the outgoing farm's state, to keep as the one farm-switch
   * backup in the same write as `state`. If the backup can't be written, nothing is.
   */
  farmSwitch?: { backup: SyncState };
  /** How an older save was settled, when the save was older than the last one applied. */
  rollback?: "accepted" | "declined";
  state: SyncState;
  /** Unrecognized IDs the save listed, by field, for the sync log. */
  unknownIds: Partial<Record<ExtractedProgressKey, string[]>>;
}

type SyncOutcome =
  | { kind: "applied"; result: SyncResult }
  | { kind: "ask"; questions: SyncQuestion[] };

interface SyncOptions {
  answers?: SyncAnswers;
  /** A new farm's starting state (default progress, empty history), used on a farm switch. */
  fresh: SyncState;
}

interface Comparison {
  differences: SyncDifference[];
  /** Facts the save agrees with whose records hold a guess, which the save replaces. */
  promotions: string[];
  /** Facts whose “keep mine” lapsed: the save now reports another value, or agrees. */
  settled: string[];
}

interface ComparisonContext {
  comparison: Comparison;
  history: ProgressHistory;
  lapsedHouseholdFacts: Set<string>;
  local: ReturnType<typeof progressFacts>;
  playtime: number | undefined;
  resolved: string[];
}

export type {
  AskReason,
  Comparison,
  ComparisonContext,
  FactsQuestion,
  SyncAnswer,
  SyncAnswers,
  SyncBundle,
  SyncDifference,
  SyncDirection,
  SyncField,
  SyncOptions,
  SyncOutcome,
  SyncPolicy,
  SyncQuestion,
  SyncResult,
  SyncState,
};
