import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { VisibilityReferences } from "./references.js";
import { resolveReference } from "./references.js";

/** Whether every part of a condition can be recorded as progress, once references are resolved. */
const canPlanConditionMutations = (
  condition: VisibilityCondition,
  references?: VisibilityReferences,
): boolean => {
  switch (condition.type) {
    case "always":
    case "hasUpperFloor":
    case "heartLevel":
    case "married":
    case "mineFloor":
    case "perkUnlocked":
    case "questAvailable":
    case "questCompleted":
    case "reachedSeason":
    case "renownLevel":
    case "skillLevel":
    case "station": {
      return true;
    }
    case "and":
    case "or": {
      return condition.conditions.every((child) => canPlanConditionMutations(child, references));
    }
    case "biomeReached":
    case "heartQuestLevel":
    case "mountVisible":
    case "perkTierReached":
    case "previousTownRank":
    case "questCategoryVisible":
    case "recipeVisible":
    case "storeUnlock": {
      const target = resolveReference(condition, references);
      return target !== undefined && canPlanConditionMutations(target, references);
    }
    case "isDating":
    case "villagerKnown": {
      return false;
    }
  }
};

export { canPlanConditionMutations };
