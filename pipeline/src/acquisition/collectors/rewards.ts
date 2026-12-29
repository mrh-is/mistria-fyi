import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RequirementContext } from "../../parse/requirements.js";
import type { ChickenStatueTargets } from "./chicken-statue-rewards.js";
import { collectChickenStatueLootSources } from "./chicken-statue-rewards.js";
import {
  collectAnimalFestivalRewardSources,
  collectFestivalStockSources,
} from "./festival-rewards.js";
import { collectLetterRewardSources } from "./letter-rewards.js";
import { collectMuseumDonationRewardSources } from "./museum-rewards.js";
import { collectQuestRewardSources } from "./quest-rewards.js";
import { collectRelationshipRewards } from "./relationship-rewards.js";
import { collectRenownRewardSources } from "./renown-rewards.js";
import type { RewardTargets } from "./reward-targets.js";

const collectRewardSources = (
  fiddle: ParsedGameData,
  targets: ChickenStatueTargets & RewardTargets,
  requirementContext: RequirementContext,
): void => {
  const { accumulator, animalCosmeticAccumulator, cosmeticAccumulator, recipes } = targets;
  collectQuestRewardSources(fiddle, targets);
  collectFestivalStockSources(fiddle, targets);
  collectAnimalFestivalRewardSources(fiddle, accumulator, animalCosmeticAccumulator);
  collectRenownRewardSources(fiddle, targets);
  collectLetterRewardSources(fiddle, accumulator, { recipes, requirementContext });
  collectMuseumDonationRewardSources(fiddle, targets);
  collectRelationshipRewards(fiddle, accumulator, cosmeticAccumulator);
  collectChickenStatueLootSources(fiddle, targets);
};

export { collectRewardSources };
