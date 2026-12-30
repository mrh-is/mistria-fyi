import type { UpgradeId } from "#lib/types/acquisition.js";
import type { CraftingStationId } from "#lib/types/tracker-data.js";

import type { LocalizedLabel } from "./segments.js";

const CRAFTING_STATION_LABELS: Record<CraftingStationId, LocalizedLabel> = {
  blacksmithing: () => "Forge",
  dragon_forge: () => "Dragon Forge",
  kitchen: () => "Kitchen",
  mill: () => "Mill",
  stone_refinery: () => "Stone Refinery",
  woodcrafting: () => "Crafting Station",
};

const UPGRADE_MESSAGES: Record<UpgradeId, LocalizedLabel> = {
  adept_kitchen: () => "Upgrade to the adept kitchen",
  cozy_kitchen: () => "Upgrade to the cozy kitchen",
  farm_bridge: () => "Expand your farm",
  stairs: () => "Upgrade your home a fourth time",
};

export { CRAFTING_STATION_LABELS, UPGRADE_MESSAGES };
