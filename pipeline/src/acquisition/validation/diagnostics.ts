import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { compareStrings } from "../../ordering.js";
import type { AcquisitionReferenceIndex, AcquisitionReferenceKind } from "../reference-index.js";
import { getSourceProvenance } from "../source-accumulator.js";

interface AcquisitionSourceDiagnostic {
  readonly fieldPath: string;
  readonly kind: AcquisitionSourceDiagnosticKind;
  readonly message: string;
  readonly sourceFieldPath?: string;
  readonly sourcePath?: string;
  readonly targetId: string;
}

type AcquisitionSourceDiagnosticKind =
  | "excluded-id-reference"
  | "malformed-payload"
  | "missing-source"
  | "recipe-cycle"
  | "unresolved-reference";

interface ValidationScope {
  readonly diagnostics: Mutable<AcquisitionSourceDiagnostic[]>;
  readonly references: Readonly<AcquisitionReferenceIndex>;
}

interface DiagnosticTarget {
  readonly diagnostics: Mutable<AcquisitionSourceDiagnostic[]>;
  readonly fieldPath: string;
  readonly source?: object | undefined;
  readonly targetId: string;
}

interface ReferenceTarget extends DiagnosticTarget, ValidationScope {}

const DIAGNOSTIC_ORDER: Record<AcquisitionSourceDiagnosticKind, number> = {
  "excluded-id-reference": 3,
  "malformed-payload": 1,
  "missing-source": 0,
  "recipe-cycle": 4,
  "unresolved-reference": 2,
};

class AcquisitionSourceValidationError extends Error {
  readonly diagnostics: readonly AcquisitionSourceDiagnostic[];

  constructor(diagnostics: readonly AcquisitionSourceDiagnostic[]) {
    super(
      `Acquisition source validation failed with ${diagnostics.length} diagnostic${diagnostics.length === 1 ? "" : "s"}:\n${diagnostics
        .map(
          (diagnostic) =>
            `[${diagnostic.kind}] ${diagnostic.targetId} at ${diagnostic.fieldPath}: ${diagnostic.message}${
              hasText(diagnostic.sourcePath)
                ? ` (from ${diagnostic.sourceFieldPath} in ${diagnostic.sourcePath})`
                : ""
            }`,
        )
        .join("\n")}`,
    );
    this.diagnostics = diagnostics;
    this.name = "AcquisitionSourceValidationError";
  }
}

const compareDiagnostics = (
  left: AcquisitionSourceDiagnostic,
  right: AcquisitionSourceDiagnostic,
): number =>
  DIAGNOSTIC_ORDER[left.kind] - DIAGNOSTIC_ORDER[right.kind] ||
  compareStrings(left.targetId, right.targetId) ||
  compareStrings(left.fieldPath, right.fieldPath) ||
  compareStrings(left.message, right.message) ||
  compareStrings(left.sourcePath ?? "", right.sourcePath ?? "");

const malformed = (
  message: string,
  { diagnostics, targetId, fieldPath, source }: DiagnosticTarget,
): void => {
  const provenance = source ? getSourceProvenance(source, fieldPath) : undefined;
  diagnostics.push({
    fieldPath,
    kind: "malformed-payload",
    message,
    ...(provenance
      ? { sourceFieldPath: provenance.fieldPath, sourcePath: provenance.sourcePath }
      : {}),
    targetId,
  });
};

interface ConditionValidationContext<
  SourceObject extends object | undefined,
> extends ReferenceTarget {
  readonly active: Mutable<Set<object>>;
  readonly source: SourceObject;
}

interface VariantValidationContext extends ReferenceTarget {
  readonly requiredNumbers: Mutable<string[]>;
  readonly requiredStrings: readonly string[];
  readonly stringReferences: Mutable<(readonly [string, AcquisitionReferenceKind])[]>;
}

export { AcquisitionSourceValidationError, compareDiagnostics, malformed };
export type {
  AcquisitionSourceDiagnostic,
  ConditionValidationContext,
  DiagnosticTarget,
  ReferenceTarget,
  ValidationScope,
  VariantValidationContext,
};
