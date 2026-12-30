import { safeParse } from "valibot";

import { isReferenceCondition, resolveReference } from "#lib/engine/visibility/references.js";
import type {
  ReferenceCondition,
  VisibilityReferences,
} from "#lib/engine/visibility/references.js";
import { VisibilitySchema } from "#lib/types/tracker-data-schema/conditions.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { DiagnosticTarget } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { isRecord } from "./json-values.js";

interface GateContext {
  readonly data: VisibilityReferences;
  readonly target: DiagnosticTarget;
  /** The references already followed on the way to a condition, for spotting a loop. */
  readonly trail: readonly string[];
}

const followReference = (condition: ReferenceCondition, context: GateContext): void => {
  const { data, target, trail } = context;
  const key = JSON.stringify(condition);
  if (trail.includes(key)) {
    malformed(`Visibility reference cycle: ${[...trail, key].join(" -> ")}`, target);
    return;
  }
  const resolved = resolveReference(condition, data);
  if (resolved) {
    checkGate(resolved, { ...context, trail: [...trail, key] });
  } else {
    malformed(`Visibility reference has no gate to resolve to: ${key}`, target);
  }
};

const checkGate = (condition: VisibilityCondition, context: GateContext): void => {
  if (condition.type === "and" || condition.type === "or") {
    for (const child of condition.conditions) {
      checkGate(child, context);
    }
  } else if (isReferenceCondition(condition)) {
    followReference(condition, context);
  }
};

/** Checks a field that holds a gate, or looks for gates inside one that doesn't. */
const checkField = (
  [key, value]: readonly [string, unknown],
  data: VisibilityReferences,
  parent: DiagnosticTarget,
): void => {
  const target = { ...parent, fieldPath: `${parent.fieldPath}.${key}` };
  const isGate = key === "visibility" || parent.fieldPath === "categoryVisibility";
  const gate = isGate ? safeParse(VisibilitySchema, value) : undefined;
  if (gate?.success === true) {
    checkGate(gate.output, { data, target, trail: [] });
  } else {
    checkGatesIn(value, data, target);
  }
};

const checkGatesIn = (
  value: unknown,
  data: VisibilityReferences,
  target: DiagnosticTarget,
): void => {
  if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) {
      checkGatesIn(child, data, { ...target, fieldPath: `${target.fieldPath}[${index}]` });
    }
  } else if (isRecord(value) && value.type !== "gamePredicate") {
    // A game predicate carries arbitrary game data, so nothing inside one is a gate.
    for (const field of Object.entries(value)) {
      checkField(field, data, target);
    }
  }
};

/**
 * Follows every visibility reference to the gate it stands for. A reference to a real record can
 * still have nothing to resolve to, such as a town rank gate on a quest that has no rank. It skips
 * data that already failed another check, because the resolver trusts the data's shape.
 */
const validateVisibilityResolution = (
  collections: Readonly<Record<string, unknown>>,
  data: VisibilityReferences,
  diagnostics: DiagnosticTarget["diagnostics"],
): void => {
  if (diagnostics.length > 0) {
    return;
  }
  for (const [collection, value] of Object.entries(collections)) {
    checkGatesIn(value, data, { diagnostics, fieldPath: collection, targetId: collection });
  }
};

export { validateVisibilityResolution };
