import type { VisibilityCondition } from "#lib/types/visibility.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

/** The unconditional visibility, shared so every module emits the same shape. */
const ALWAYS_VISIBLE: VisibilityCondition = Object.freeze({ type: "always" });

const simplifyConjunction = (
  condition: Extract<VisibilityCondition, { type: "and" }>,
): VisibilityCondition => {
  const simplified = condition.conditions
    .map(simplifyCondition)
    .filter((nested) => nested.type !== "always");
  if (!isNonEmptyArray(simplified)) {
    return ALWAYS_VISIBLE;
  }
  if (simplified.length === 1) {
    return simplified[0];
  }
  return {
    conditions: simplified,
    type: "and",
  };
};

const simplifyDisjunction = (
  condition: Extract<VisibilityCondition, { type: "or" }>,
): VisibilityCondition => {
  const simplified = condition.conditions.map(simplifyCondition);
  if (simplified.some((nested) => nested.type === "always")) {
    return ALWAYS_VISIBLE;
  }
  if (!isNonEmptyArray(simplified)) {
    return ALWAYS_VISIBLE;
  }
  if (simplified.length === 1) {
    return simplified[0];
  }
  return {
    conditions: simplified,
    type: "or",
  };
};

const simplifyCondition = (condition: VisibilityCondition): VisibilityCondition => {
  if (condition.type === "and") {
    return simplifyConjunction(condition);
  }
  if (condition.type === "or") {
    return simplifyDisjunction(condition);
  }
  return condition;
};

/** Combines conditions that may turn out to be none at all, which means always visible. */
const visibilityOf = (
  type: "and" | "or",
  conditions: readonly VisibilityCondition[],
): VisibilityCondition =>
  isNonEmptyArray(conditions) ? simplifyCondition({ conditions, type }) : ALWAYS_VISIBLE;

export { ALWAYS_VISIBLE, simplifyCondition, visibilityOf };
