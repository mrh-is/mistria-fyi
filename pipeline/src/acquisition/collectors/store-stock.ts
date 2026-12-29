import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { SourceFieldLocation } from "../../data-shapes.js";
import { toStoreId } from "../../ids.js";
import type { RequirementContext } from "../../parse/requirements.js";
import { parseRequirements } from "../../parse/requirements.js";
import type { PipelineSource as Source } from "../pipeline-source.js";
import { projectRequirements } from "../requirement-projector.js";

interface StoreStockContext {
  readonly baseAvailability: AvailabilityCondition | undefined;
  readonly requirementContext: RequirementContext;
  readonly storeId: string;
}

const buildStoreSource = (
  storeId: string,
  availability: AvailabilityCondition | undefined,
): Source => ({
  ...(availability ? { availability } : {}),
  storeId: toStoreId(storeId),
  type: "store",
});

const combineAvailability = (
  base: AvailabilityCondition | undefined,
  requirement: AvailabilityCondition | undefined,
): AvailabilityCondition | undefined => {
  if (!base && !requirement) {
    return undefined;
  }
  if (!base) {
    return requirement;
  }
  if (!requirement) {
    return base;
  }
  if (requirement.type === "always") {
    return base;
  }
  return simplifyAvailabilityCondition({
    conditions: [base, requirement],
    type: "all",
  });
};

const projectStockRequirements = (
  requirements: unknown,
  entityId: string,
  context: RequirementContext,
): { availability: AvailabilityCondition | undefined; visibility: VisibilityCondition } => {
  const location: SourceFieldLocation = {
    entityId,
    fieldPath: "requirements",
    sourcePath: "fiddle/stores.toml",
  };
  const expression = parseRequirements(requirements, context, location);
  const projected = projectRequirements(expression, context, location);
  return {
    availability: requirements === undefined ? undefined : projected.availability,
    visibility: projected.spoilerVisibility,
  };
};

export { buildStoreSource, combineAvailability, projectStockRequirements };
export type { StoreStockContext };
