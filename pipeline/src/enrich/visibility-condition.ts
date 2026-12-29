import type { VisibilityCondition } from "#lib/types/visibility.js";

/** The unconditional visibility, shared so every module emits the same shape. */
export const ALWAYS_VISIBLE: VisibilityCondition = Object.freeze({ type: "always" });

export const simplifyCondition = (condition: VisibilityCondition): VisibilityCondition => {
  if (condition.type === "and") {
    const simplified = condition.conditions
      .map(simplifyCondition)
      .filter((c) => c.type !== "always");
    if (simplified.length === 0) {
      return ALWAYS_VISIBLE;
    }
    if (simplified.length === 1) {
      return simplified[0];
    }
    return {
      conditions: simplified as [VisibilityCondition, ...VisibilityCondition[]],
      type: "and",
    };
  }
  if (condition.type === "or") {
    const simplified = condition.conditions.map(simplifyCondition);
    if (simplified.some((c) => c.type === "always")) {
      return ALWAYS_VISIBLE;
    }
    if (simplified.length === 0) {
      return ALWAYS_VISIBLE;
    }
    if (simplified.length === 1) {
      return simplified[0];
    }
    return {
      conditions: simplified as [VisibilityCondition, ...VisibilityCondition[]],
      type: "or",
    };
  }
  return condition;
};
