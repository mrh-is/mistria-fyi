import { SEASONS } from "#lib/types/tracker-data.js";

import type { AcquisitionReferenceKind } from "../reference-index.js";
import { getSourceProvenance } from "../source-accumulator.js";
import type { DiagnosticTarget, ReferenceTarget } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { getDenseJsonArrayValues, isFiniteNumber, isRecord } from "./json-values.js";

interface ReferenceField {
  readonly field: string;
  readonly kind: AcquisitionReferenceKind;
}

interface IdArrayValidationContext extends ReferenceTarget {
  readonly nonEmpty: boolean;
}

const SEASON_VALUES = new Set<string>(SEASONS);

const optionalNumber = (
  value: Readonly<Record<string, unknown>>,
  field: string,
  target: DiagnosticTarget,
): void => {
  if (field in value) {
    requireNumber(value, field, target);
  }
};

const optionalReference = (
  source: Readonly<Record<string, unknown>>,
  { field, kind }: ReferenceField,
  target: ReferenceTarget,
): void => {
  const { fieldPath } = target;
  if (!(field in source)) {
    return;
  }
  if (requireString(source, field, { ...target, source })) {
    reference(kind, source[field], { ...target, fieldPath: `${fieldPath}.${field}`, source });
  }
};

const optionalReferenceArray = (
  source: Readonly<Record<string, unknown>>,
  referenceField: ReferenceField,
  target: ReferenceTarget,
): void => {
  if (referenceField.field in source) {
    requiredReferenceArray(source, referenceField, target);
  }
};

const reference = (kind: AcquisitionReferenceKind, id: unknown, target: ReferenceTarget): void => {
  const { diagnostics, fieldPath, references, source, targetId } = target;
  if (typeof id !== "string") {
    malformed(`Expected a string ${referenceLabel(kind)} ID`, target);
    return;
  }
  const provenance = source ? getSourceProvenance(source, fieldPath) : undefined;
  if (references.isExcluded(kind, id)) {
    diagnostics.push({
      fieldPath,
      kind: "excluded-id-reference",
      message: `Excluded ${referenceLabel(kind)} ID "${id}" is still referenced`,
      ...(provenance
        ? { sourceFieldPath: provenance.fieldPath, sourcePath: provenance.sourcePath }
        : {}),
      targetId,
    });
  } else if (!references.has(kind, id)) {
    diagnostics.push({
      fieldPath,
      kind: "unresolved-reference",
      message: `Unknown ${referenceLabel(kind)} ID "${id}"`,
      ...(provenance
        ? { sourceFieldPath: provenance.fieldPath, sourcePath: provenance.sourcePath }
        : {}),
      targetId,
    });
  }
};

const referenceLabel = (kind: AcquisitionReferenceKind): string =>
  kind.replaceAll(/[A-Z]/gu, (character) => ` ${character.toLowerCase()}`);

const requiredReferenceArray = (
  source: Readonly<Record<string, unknown>>,
  { field, kind }: ReferenceField,
  target: ReferenceTarget,
): void => {
  const { fieldPath } = target;
  const ids = requireStringArray(source, field, { ...target, source });
  if (ids) {
    for (const [index, id] of ids.entries()) {
      reference(kind, id, { ...target, fieldPath: `${fieldPath}.${field}[${index}]`, source });
    }
  }
};

const requireNumber = (
  value: Readonly<Record<string, unknown>>,
  field: string,
  target: DiagnosticTarget,
): boolean => {
  const { fieldPath } = target;
  if (isFiniteNumber(value[field])) {
    return true;
  }
  malformed("Expected a finite number", { ...target, fieldPath: `${fieldPath}.${field}` });
  return false;
};

const requireString = <Field extends string>(
  value: Readonly<Record<string, unknown>>,
  field: Field,
  target: DiagnosticTarget,
): value is Record<Field, string> & Record<string, unknown> => {
  const { fieldPath } = target;
  if (typeof value[field] === "string") {
    return true;
  }
  malformed("Expected a string", { ...target, fieldPath: `${fieldPath}.${field}` });
  return false;
};

const requireStringArray = (
  value: Readonly<Record<string, unknown>>,
  field: string,
  target: DiagnosticTarget,
): string[] | undefined => {
  const { fieldPath } = target;
  const entries = getDenseJsonArrayValues(value[field]);
  if (entries?.every((entry) => typeof entry === "string") === true) {
    return entries;
  }
  malformed("Expected an array of strings", { ...target, fieldPath: `${fieldPath}.${field}` });
  return undefined;
};

const requireRecord = (
  value: unknown,
  target: DiagnosticTarget,
): Record<string, unknown> | undefined => {
  if (isRecord(value)) {
    return value;
  }
  malformed("Expected an object", target);
  return undefined;
};

/** Checks a required array of ID strings and resolves each one; non-strings are malformed. */
const validateIdArray = (
  value: unknown,
  kind: AcquisitionReferenceKind,
  target: IdArrayValidationContext,
): void => {
  const { fieldPath, nonEmpty } = target;
  const entries = getDenseJsonArrayValues(value);
  if (!entries) {
    malformed("Expected an array of IDs", target);
    return;
  }
  if (nonEmpty && entries.length === 0) {
    malformed("Expected at least one ID", target);
  }
  for (const [index, id] of entries.entries()) {
    reference(kind, id, { ...target, fieldPath: `${fieldPath}[${index}]` });
  }
};

export {
  optionalNumber,
  optionalReference,
  optionalReferenceArray,
  reference,
  requiredReferenceArray,
  requireNumber,
  requireRecord,
  requireString,
  requireStringArray,
  SEASON_VALUES,
  validateIdArray,
};
