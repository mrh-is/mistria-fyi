import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { mapNonEmpty } from "#lib/utils/record.js";

import { ALWAYS_VISIBLE, simplifyCondition } from "./visibility-condition.js";

const availabilityToVisibility = (condition?: AvailabilityCondition): VisibilityCondition => {
  if (!condition) {
    return ALWAYS_VISIBLE;
  }

  switch (condition.type) {
    case "all":
    case "any": {
      return simplifyCondition({
        conditions: mapNonEmpty(condition.conditions, availabilityToVisibility),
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

const toAvailableVisibility = (condition: VisibilityCondition): VisibilityCondition => {
  switch (condition.type) {
    case "always":
    case "biomeReached":
    case "hasUpperFloor":
    case "heartLevel":
    case "heartQuestLevel":
    case "isDating":
    case "married":
    case "mineFloor":
    case "mountVisible":
    case "perkTierReached":
    case "perkUnlocked":
    case "previousTownRank":
    case "questAvailable":
    case "questCategoryVisible":
    case "reachedSeason":
    case "recipeVisible":
    case "renownLevel":
    case "skillLevel":
    case "villagerKnown":
    case "station": {
      return condition;
    }
    case "and":
    case "or": {
      return simplifyCondition({
        conditions: mapNonEmpty(condition.conditions, toAvailableVisibility),
        type: condition.type,
      });
    }
    case "storeUnlock": {
      return { ...condition, state: "available" };
    }
    case "questCompleted": {
      return { questId: condition.questId, type: "questAvailable" };
    }
  }
};

export { availabilityToVisibility, toAvailableVisibility };
