import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import { getRenownPresentation } from "#lib/presentation/renown-presentation.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId, TreasureChestTierId } from "#lib/types/tracker-data.js";
import { formatNumber } from "#lib/utils/format.js";
import { recordKeys } from "#lib/utils/record.js";

interface RenownRewardDisplay {
  amount?: string;
  chest: boolean;
  label: string;
  level: number;
  sprite?: string;
}

type RenownReward = (typeof trackerData.renown.rewards)[number];

const CHEST_PREFIX = "treasure_box_";

/** Each fishing chest's item is named for its tier. */
const requireChestTier = (itemId: ItemId): TreasureChestTierId => {
  const tier = recordKeys(trackerData.treasureChestTiers).find(
    (id) => itemId === `${CHEST_PREFIX}${id}`,
  );
  if (tier === undefined) {
    throw new Error(`No treasure chest tier for ${itemId}`);
  }
  return tier;
};

const itemName = (itemId: ItemId, locale: LocaleCode): string =>
  // Fishing chests have their own name chunk, shared with the source ledgers.
  itemId.startsWith(CHEST_PREFIX)
    ? getName("treasure-chest-tiers", requireChestTier(itemId), locale)
    : getName("items", itemId, locale);

const rewardName = (reward: RenownReward, locale: LocaleCode): string => {
  switch (reward.type) {
    case "item": {
      return itemName(reward.itemId, locale);
    }
    case "cosmetic": {
      return getName("cosmetics", reward.cosmeticId, locale);
    }
    case "money": {
      return `${formatNumber(reward.amount, locale)} Tesserae`;
    }
  }
};

const renownRewards = (
  locale: LocaleCode,
  reachedLevel: number,
  showSpoilers: boolean,
): RenownRewardDisplay[] => {
  const { rewards, townRanks } = trackerData.renown;
  return rewards.map((reward, index) => {
    const level = index + 1;
    const printed = formatNumber(level, locale);
    const { currentRank, currentRankIndex } = getRenownPresentation(level, townRanks);
    const rank =
      showSpoilers || reachedLevel >= currentRank.levels.start
        ? getName("town-ranks", String(currentRankIndex), locale)
        : "Upcoming";
    const chest = reward.type === "item" && reward.itemId.startsWith(CHEST_PREFIX);
    return {
      amount: reward.type === "money" ? formatNumber(reward.amount, locale) : undefined,
      chest,
      label: `Level ${printed}, ${rank}: ${rewardName(reward, locale)}`,
      level,
      sprite: reward.type === "item" && !chest ? reward.itemId : undefined,
    };
  });
};

export { renownRewards };
export type { RenownRewardDisplay };
