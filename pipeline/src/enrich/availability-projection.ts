import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import { ALWAYS_VISIBLE, simplifyCondition } from "./visibility-condition.js";

export const availabilityToVisibility = (
  condition?: AvailabilityCondition,
): VisibilityCondition => {
  if (!condition) {
    return ALWAYS_VISIBLE;
  }

  switch (condition.type) {
    case "all":
    case "any": {
      return simplifyCondition({
        conditions: condition.conditions.map(availabilityToVisibility) as [
          VisibilityCondition,
          ...VisibilityCondition[],
        ],
        type: condition.type === "all" ? "and" : "or",
      });
    }
    case "always":
    case "hasUpperFloor":
    case "heartLevel":
    case "isDating":
    case "mineFloor":
    case "perkUnlocked":
    case "reachedSeason":
    case "renownLevel":
    case "skillLevel": {
      return condition;
    }
    case "dateUnlocked":
    case "gamePredicate":
    case "itemAcquired":
    case "not":
    case "season":
    case "time":
    case "weather": {
      return ALWAYS_VISIBLE;
    }
    case "quest": {
      return condition.state === "completed"
        ? { questId: condition.questId, type: "questCompleted" }
        : { questId: condition.questId, type: "questAvailable" };
    }
  }
};

export const toAvailableVisibility = (condition: VisibilityCondition): VisibilityCondition => {
  switch (condition.type) {
    case "always":
    case "hasUpperFloor":
    case "heartLevel":
    case "isDating":
    case "married":
    case "mineFloor":
    case "perkUnlocked":
    case "questAvailable":
    case "reachedSeason":
    case "renownLevel":
    case "skillLevel":
    case "villagerKnown":
    case "station": {
      return condition;
    }
    case "and":
    case "or": {
      return simplifyCondition({
        conditions: condition.conditions.map(toAvailableVisibility) as [
          VisibilityCondition,
          ...VisibilityCondition[],
        ],
        type: condition.type,
      });
    }
    case "questCompleted": {
      return { questId: condition.questId, type: "questAvailable" };
    }
  }
};
