import type { FarmIdentity } from "#lib/types/save-identity.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";

import type { ExtractedProgressKey, SaveExtraction } from "../import-save/extraction.js";
import type { FactKind } from "../progress-fields.js";
import type { ProgressHistory, ProvenanceSource } from "../provenance.js";

/** What sync reads & writes. Plain data: pass a snapshot, never the store's reactive state. */
interface SyncState {
  /** The farm the progress belongs to, or `null` when it was never identified. */
  readonly farm: FarmIdentity | null;
  readonly history: ProgressHistory;
  readonly progress: ProgressState;
}

/** One save to apply: its extraction & the farm it identifies (see `readSaveIdentity`). */
interface SyncBundle {
  readonly extraction: SaveExtraction;
  readonly farm: FarmIdentity;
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
  readonly applied: boolean;
  readonly direction: SyncDirection;
  readonly field: SyncField;
  readonly key: string;
  readonly kind: FactKind;
  /** The stored value; `undefined` at the default (unticked, zero, `none`). */
  readonly local: string | undefined;
  readonly policy: SyncPolicy;
  /** The stored fact's provenance; `undefined` for a fact with no history. */
  readonly provenance: ProvenanceSource | undefined;
  /** Why it asked first, when it did. */
  readonly reason?: AskReason;
  /** The save's value; `undefined` when the save says it's at the default. */
  readonly save: string | undefined;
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
  | { readonly id: string; readonly kind: "farm" }
  | {
      readonly id: string;
      readonly kind: "older-save";
      readonly lastPlaytime: number;
      readonly playtime: number;
    }
  | FactsQuestion;

interface FactsQuestion {
  readonly differences: readonly SyncDifference[];
  /** `household` covers dependent facts across fields; each difference keeps its actual field. */
  readonly field: "household" | SyncField;
  readonly id: string;
  readonly kind: "facts";
  readonly reason: AskReason;
}

type SyncAnswer = "accept" | "keep" | "new-farm" | "same-farm";

/** Answers keyed by {@link SyncQuestion} `id`. An answer that doesn't fit its question is ignored. */
type SyncAnswers = Readonly<Record<string, SyncAnswer>>;

interface SyncResult {
  /** Every difference & how it was settled, for the notices & the sync log. */
  readonly differences: readonly SyncDifference[];
  /**
   * Set when the save is another farm's: the outgoing farm's state, to keep as the one farm-switch
   * backup in the same write as `state`. If the backup can't be written, nothing is.
   */
  readonly farmSwitch?: { readonly backup: SyncState };
  /** How an older save was settled, when the save was older than the last one applied. */
  readonly rollback?: "accepted" | "declined";
  readonly state: SyncState;
  /** Unrecognized IDs the save listed, by field, for the sync log. */
  readonly unknownIds: Readonly<Partial<Record<ExtractedProgressKey, readonly string[]>>>;
}

type SyncOutcome =
  | { readonly kind: "applied"; readonly result: SyncResult }
  | { readonly kind: "ask"; readonly questions: readonly SyncQuestion[] };

interface SyncOptions {
  readonly answers?: SyncAnswers;
  /** A new farm's starting state (default progress, empty history), used on a farm switch. */
  readonly fresh: SyncState;
}

interface Comparison {
  /** Each difference starts unapplied, and later steps change its policy & outcome. */
  readonly differences: readonly Mutable<SyncDifference>[];
  /** Facts the save agrees with whose records hold a guess, which the save replaces. */
  readonly promotions: readonly string[];
  /** Facts whose “keep mine” lapsed: the save now reports another value, or agrees. */
  readonly settled: readonly string[];
}

interface ComparisonContext {
  readonly comparison: Mutable<Comparison>;
  readonly history: ProgressHistory;
  readonly lapsedHouseholdFacts: Mutable<Set<string>>;
  readonly local: ReadonlyMap<string, string>;
  readonly playtime: number | undefined;
  readonly resolved: readonly string[];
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
