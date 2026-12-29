import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import { ALWAYS_VISIBLE, visibilityOf } from "../enrich/visibility-condition.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-entry.js";
import type { RequirementContext, RequirementExpression } from "../parse/requirements.js";
import { projectPredicate } from "./availability-projectors.js";
import { projectSpoilerPredicate } from "./spoiler-projectors.js";

interface RequirementProjection {
  readonly availability: AvailabilityCondition;
  readonly spoilerVisibility: VisibilityCondition;
}

const projectRequirementGroup = (
  expression: Extract<RequirementExpression, { all: unknown } | { any: unknown }>,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): RequirementProjection => {
  const all = "all" in expression;
  const children = ("all" in expression ? expression.all : expression.any).map((child) =>
    projectRequirements(child, context, sourceLocation),
  );
  const availabilityConditions = children.map((child) => child.availability);
  let availability: AvailabilityCondition = all
    ? { type: "always" }
    : { condition: { type: "always" }, type: "not" };
  if (isNonEmptyArray(availabilityConditions)) {
    availability = simplifyAvailabilityCondition({
      conditions: availabilityConditions,
      type: all ? "all" : "any",
    }) ?? { type: "always" };
  }
  return {
    availability,
    spoilerVisibility: visibilityOf(
      all ? "and" : "or",
      children.map((child) => child.spoilerVisibility),
    ),
  };
};

/** One native-tree traversal, with independent acquisition & spoiler policies at each leaf. */
const projectRequirements = (
  expression: RequirementExpression,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): RequirementProjection => {
  if ("all" in expression || "any" in expression) {
    return projectRequirementGroup(expression, context, sourceLocation);
  }
  if ("not" in expression) {
    const child = projectRequirements(expression.not, context, sourceLocation);
    return {
      availability: simplifyAvailabilityCondition({
        condition: child.availability,
        type: "not",
      }) ?? { type: "always" },
      spoilerVisibility: ALWAYS_VISIBLE,
    };
  }
  return {
    availability: projectPredicate(expression, context, sourceLocation),
    spoilerVisibility: projectSpoilerPredicate(expression, context.cutsceneMap, sourceLocation),
  };
};

const projectRequirementExpressionToAvailability = (
  expression: RequirementExpression,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): AvailabilityCondition => projectRequirements(expression, context, sourceLocation).availability;

const resolveToVisibility = (
  expression: RequirementExpression,
  cutsceneMap: CutsceneQuestMap,
): VisibilityCondition =>
  projectRequirements(
    expression,
    { cutsceneMap, namedRequirements: {}, primitivePredicates: new Set() },
    { fieldPath: "requirements", sourcePath: "native requirements" },
  ).spoilerVisibility;

export { projectRequirementExpressionToAvailability, projectRequirements, resolveToVisibility };
export type { RequirementProjection };
