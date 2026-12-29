/** Expected English ordinal localization keys, not acquisition overrides. Native equality is required by Localizer. */
const BIOME_ENGLISH_NAMES = [
  "Upper Mines",
  "The Tide Caverns",
  "Deep Earth",
  "The Lava Caves",
  "Ancient Ruins",
] as const;
const RANK_ENGLISH_NAMES = [
  "Wood",
  "Stone",
  "Copper",
  "Ruby",
  "Iron",
  "Sapphire",
  "Silver",
  "Emerald",
  "Gold",
  "Diamond",
  "Mistril",
] as const;

const SKILL_ENGLISH_NAMES: Readonly<Record<string, string>> = {
  archaeology: "Archaeology",
  blacksmithing: "Blacksmithing",
  combat: "Combat",
  cooking: "Cooking",
  farming: "Farming",
  fishing: "Fishing",
  mining: "Mining",
  ranching: "Ranching",
  woodcrafting: "Woodcrafting",
};

export { BIOME_ENGLISH_NAMES, RANK_ENGLISH_NAMES, SKILL_ENGLISH_NAMES };
