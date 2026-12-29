import type { LevelIssue } from "#lib/engine/progress.js";
import type { Season, Weather } from "#lib/types/tracker-data.js";
import type { MergeResult, ProgressState } from "#lib/types/user-progress.js";

import type { DiagnosticIdSource } from "../diagnostic-id-sources.js";

// ─── Import result ──────────────────────────────────────────────────

/** What a native save import changed, skipped as a conflict, or warned about. */
interface SaveImportReport extends MergeResult {
  warnings: SaveImportWarning[];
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
  | { code: "level"; issue: LevelIssue; key: string; max: number; value: string }
  | { code: "not-a-list"; path: string }
  | { code: "not-an-object"; path: string }
  | { code: "unknown-id"; id: string; path: DiagnosticIdSource }
  | { code: "unreadable-entries"; count: number; path: string }
  | { code: "unrecognized-player"; file: string };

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
  | { code: "absent"; path: string }
  | { code: "invalid-value"; path: string }
  | SaveImportWarning;

/** One fact extracted from a save. */
interface ExtractedField<Value> {
  completeness: FieldCompleteness;
  /** The diagnostics that concern this field, in extraction order. */
  diagnostics: SaveDiagnostic[];
  /** Game IDs the save lists that the tracker deliberately doesn't track; never a problem. */
  untracked: string[];
  /** What the save records, or `undefined` when nothing could be read: never an invented empty. */
  value: undefined | Value;
}

/** The progress facts a save holds. */
type ExtractedProgressKey = keyof ProgressState;

type SaveFields = { [Key in ExtractedProgressKey]: ExtractedField<ProgressState[Key]> };

/** A game version as `info` records it (`{ major, minor, patch, pre }`). */
interface GameVersion {
  major: number;
  minor: number;
  patch: number;
  pre: null | string;
}

/** Facts that identify a save across imports, from its `info` & `header` sections. */
interface SaveIdentity {
  /** `info.creation_version`: the game version that created the save, fixed for its lifetime. */
  creationVersion: ExtractedField<GameVersion>;
  /** `header.playtime`, in seconds; it only grows as the save is played. */
  playtime: ExtractedField<number>;
}

/** The in-game day the save was made on, from `gamedata.date` & `gamedata.weather`. */
interface SaveDayFields {
  day?: number;
  season: ExtractedField<Season>;
  weather: ExtractedField<Weather>;
}

interface SaveExtraction {
  day: SaveDayFields;
  /** Every diagnostic in extraction order, including section-level ones no field owns. */
  diagnostics: SaveDiagnostic[];
  fields: SaveFields;
  identity: SaveIdentity;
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
