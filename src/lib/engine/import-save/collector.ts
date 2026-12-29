import { getOrCreate } from "#lib/utils/record.js";

import type { ExtractedField, FieldKey, SaveDiagnostic } from "./extraction.js";

/**
 * Fields whose readable source can still leave the choice unknown:
 *
 * - **Child choice:** only wanting children leaves evidence (a child, a pending child or visit, or the
 *   spouse's pregnancy quest); choosing none looks the same as not choosing yet. A positive
 *   choice is definitive; the undeclared value remains partial.
 */
const PARTIAL_FIELDS: ReadonlySet<FieldKey> = new Set<FieldKey>(["childChoice"]);

const makesUnknown = (diagnostic: SaveDiagnostic): boolean =>
  !(diagnostic.code === "level" && diagnostic.issue === "above-max");

interface FieldRecord {
  diagnostics: SaveDiagnostic[];
  untracked: string[];
}

/** What the readers report while they extract a save, by the field it concerns. */
interface Collector {
  readonly diagnostics: readonly SaveDiagnostic[];
  readonly finish: <Value>(field: FieldKey, value: undefined | Value) => ExtractedField<Value>;
  /** Records a diagnostic once, against every field it concerns. */
  readonly report: (diagnostic: SaveDiagnostic, fields: readonly FieldKey[]) => void;
  readonly untracked: (id: string, fields: readonly FieldKey[]) => void;
}

const createCollector = (): Collector => {
  const diagnostics: SaveDiagnostic[] = [];
  const records: Partial<Record<FieldKey, FieldRecord>> = {};
  const recordFor = (field: FieldKey) =>
    getOrCreate(records, field, (): FieldRecord => ({ diagnostics: [], untracked: [] }));

  return {
    diagnostics,
    finish(field, value) {
      const { diagnostics: fieldDiagnostics, untracked } = recordFor(field);
      const complete =
        value !== undefined &&
        (!PARTIAL_FIELDS.has(field) || (field === "childChoice" && value === "yes")) &&
        !fieldDiagnostics.some((diagnostic) => makesUnknown(diagnostic));
      return {
        completeness: complete ? "complete" : "unknown",
        diagnostics: fieldDiagnostics,
        untracked,
        value,
      };
    },
    report(diagnostic, fields) {
      diagnostics.push(diagnostic);
      for (const field of fields) {
        recordFor(field).diagnostics.push(diagnostic);
      }
    },
    untracked(id, fields) {
      for (const field of fields) {
        recordFor(field).untracked.push(id);
      }
    },
  };
};

export { createCollector };
export type { Collector };
