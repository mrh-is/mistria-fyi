import type { LevelIssue } from "#lib/engine/progress.js";
import type { Season, Weather } from "#lib/types/tracker-data.js";
import type { MergeResult, ProgressState } from "#lib/types/user-progress.js";

import type { DiagnosticIdSource } from "../diagnostic-id-sources.js";

// ─── Import result ──────────────────────────────────────────────────

/** What a native save import changed, skipped as a conflict, or warned about. */
interface SaveImportReport extends MergeResult {
  readonly warnings: readonly SaveImportWarning[];
}

/**
 * A problem with part of a save that the import skipped, localized by the UI. `path` names the
 * save field (e.g. `player.cosmetic_unlocks`) and `file` a save section or file name; both are
 * save-format identifiers, not UI text.
 *
 * - `unknown-id`: an ID neither the tracker nor its list of untracked game IDs recognizes.
 * - `not-a-list` / `not-an-object`: a field of the wrong shape.
 * - `unreadable-entries`: list entries of the wrong shape.
 * - `level`: a numeric fact out of its domain; see `normalizeLevel` in `progress.ts`.
 * - `unrecognized-player`: a player section with no recognized progress fields.
 */
type SaveImportWarning =
  | {
      readonly code: "level";
      readonly issue: LevelIssue;
      readonly key: string;
      readonly max: number;
      readonly value: string;
    }
  | { readonly code: "not-a-list"; readonly path: string }
  | { readonly code: "not-an-object"; readonly path: string }
  | { readonly code: "unknown-id"; readonly id: string; readonly path: DiagnosticIdSource }
  | { readonly code: "unreadable-entries"; readonly count: number; readonly path: string }
  | { readonly code: "unrecognized-player"; readonly file: string };

// ─── Extraction contract ────────────────────────────────────────────

/**
 * Whether a field's value is the save's whole record of that fact (`complete`), or only what could
 * be read (`unknown`). Only a complete field can say something is *not* done; an unknown one can
 * only add progress.
 */
type FieldCompleteness = "complete" | "unknown";

/**
 * Why a field is `unknown`, or what extraction adjusted. Every diagnostic makes its field
 * `unknown` except a `level` clamped from above its maximum, whose value is still known to be at
 * least the maximum.
 *
 * - `absent`: the field, its key, or its whole section isn't in the save.
 * - `invalid-value`: a scalar of the wrong type or domain that the import reads without a
 *   user-facing warning (renown, the upper floor, the calendar date, & identity facts).
 * - Every {@link SaveImportWarning} code, which the import also shows the player.
 */
type SaveDiagnostic =
  | { readonly code: "absent"; readonly path: string }
  | { readonly code: "invalid-value"; readonly path: string }
  | SaveImportWarning;

/** One fact extracted from a save. */
interface ExtractedField<Value> {
  readonly completeness: FieldCompleteness;
  /** The diagnostics that concern this field, in extraction order. */
  readonly diagnostics: readonly SaveDiagnostic[];
  /** Game IDs the save lists that the tracker deliberately doesn't track; never a problem. */
  readonly untracked: readonly string[];
  /** What the save records, or `undefined` when nothing could be read: never an invented empty. */
  readonly value: undefined | Value;
}

/** The progress facts a save holds. */
type ExtractedProgressKey = keyof ProgressState;

type SaveFields = { readonly [Key in ExtractedProgressKey]: ExtractedField<ProgressState[Key]> };

/** A game version as `info` records it (`{ major, minor, patch, pre }`). */
interface GameVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: null | string;
}

/** Facts that identify a save across imports, from its `info` & `header` sections. */
interface SaveIdentity {
  /** `info.creation_version`: the game version that created the save, fixed for its lifetime. */
  readonly creationVersion: ExtractedField<GameVersion>;
  /** `header.playtime`, in seconds; it only grows as the save is played. */
  readonly playtime: ExtractedField<number>;
}

/** The in-game day the save was made on, from `gamedata.date` & `gamedata.weather`. */
interface SaveDayFields {
  readonly day?: number;
  readonly season: ExtractedField<Season>;
  readonly weather: ExtractedField<Weather>;
  readonly year?: number;
}

interface SaveExtraction {
  readonly day: SaveDayFields;
  /** Every diagnostic in extraction order, including section-level ones no field owns. */
  readonly diagnostics: readonly SaveDiagnostic[];
  readonly fields: SaveFields;
  readonly identity: SaveIdentity;
}

type FieldKey = ExtractedProgressKey | keyof SaveDayFields | keyof SaveIdentity;

/** Whether a diagnostic is one the import shows the player. */
const isSaveImportWarning = (diagnostic: SaveDiagnostic): diagnostic is SaveImportWarning =>
  diagnostic.code !== "absent" && diagnostic.code !== "invalid-value";

export { isSaveImportWarning };
export type {
  ExtractedField,
  ExtractedProgressKey,
  FieldCompleteness,
  FieldKey,
  GameVersion,
  SaveDayFields,
  SaveDiagnostic,
  SaveExtraction,
  SaveFields,
  SaveIdentity,
  SaveImportReport,
  SaveImportWarning,
};
