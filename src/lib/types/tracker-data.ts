import type { Brand, InferOutput } from "valibot";

// oxlint-disable-next-line import/no-namespace -- every type below is derived from the schema of the same name
import type * as schemas from "./tracker-data-schema.js";

export type {
  ActivityId,
  AvailabilityCondition,
  JsonValue,
  LocationId,
  MonsterId,
  Source,
  StationId,
  WaterType,
} from "./acquisition.js";

export type AlmanacCategoryId = Brand<"AlmanacCategoryId"> & string;
export type AnimalId = Brand<"AnimalId"> & string;
export type AnimalVariantId = Brand<"AnimalVariantId"> & string;
export type CosmeticId = Brand<"CosmeticId"> & string;
export type DateId = Brand<"DateId"> & string;
export type FestivalId = Brand<"FestivalId"> & string;
export type ItemId = Brand<"ItemId"> & string;
export type MinesBiomeId = Brand<"MinesBiomeId"> & string;
export type MineSealId = Brand<"MineSealId"> & string;
export type MountAppearanceId = Brand<"MountAppearanceId"> & string;
export type MuseumWingId = Brand<"MuseumWingId"> & string;
export type MuseumWingSetId = Brand<"MuseumWingSetId"> & string;
export type PerkId = Brand<"PerkId"> & string;
export type PetCosmeticSetId = Brand<"PetCosmeticSetId"> & string;
export type PetSkinId = Brand<"PetSkinId"> & string;
export type QuestId = Brand<"QuestId"> & string;
export type RecipeId = Brand<"RecipeId"> & string;
export type SkillId = Brand<"SkillId"> & string;
export type SpellId = Brand<"SpellId"> & string;
export type StoreId = Brand<"StoreId"> & string;
export type TreasureChestTierId = Brand<"TreasureChestTierId"> & string;
export type VillagerId = Brand<"VillagerId"> & string;
export type AnyId = Brand<string> & string;

/** Schemas are imported only as types: generated data is validated by the pipeline. */
export type AlmanacCategory = InferOutput<typeof schemas.AlmanacCategorySchema>;
export type AlmanacEntry = InferOutput<typeof schemas.AlmanacEntrySchema>;
export type Animal = InferOutput<typeof schemas.AnimalSchema>;
export type AnimalVariant = InferOutput<typeof schemas.AnimalVariantSchema>;
export type AnimalVariantTier = InferOutput<typeof schemas.AnimalVariantTierSchema>;
export type Cosmetic = InferOutput<typeof schemas.CosmeticSchema>;
export type CosmeticSlotMeta = InferOutput<typeof schemas.CosmeticSlotMetaSchema>;
export type Item = InferOutput<typeof schemas.ItemSchema>;
export type MinesBiome = InferOutput<typeof schemas.MinesBiomeSchema>;
export type MineSeal = InferOutput<typeof schemas.MineSealSchema>;
export type Mount = InferOutput<typeof schemas.MountSchema>;
export type MuseumWing = InferOutput<typeof schemas.MuseumWingSchema>;
export type MuseumWingSet = InferOutput<typeof schemas.MuseumWingSetSchema>;
export type PerkTier = InferOutput<typeof schemas.PerkTierSchema>;
export type Skill = InferOutput<typeof schemas.SkillSchema>;
export type SourcedEntity = InferOutput<typeof schemas.SourcedEntitySchema>;
export type StoryQuest = InferOutput<typeof schemas.StoryQuestSchema>;
export type TownRank = InferOutput<typeof schemas.TownRankSchema>;
export type TrackerData = InferOutput<typeof schemas.TrackerDataSchema>;
export type TrackerEntity = InferOutput<typeof schemas.TrackerEntitySchema>;
export type Villager = InferOutput<typeof schemas.VillagerSchema>;
export type AnimalCosmetic = SourcedEntity;
export type CosmeticSlot = Cosmetic["slot"];
export type VillagerDate = SourcedEntity;
/** The Mistmare's ride-able skins; names live in the mount locale chunk. */
export type MountAppearance = SourcedEntity;
/** A Mistmare perk bought at the Horse Statue; names live in the perks locale chunk. */
export type MountPerk = SourcedEntity;
export type PetCosmeticSet = SourcedEntity;
export type PetSkin = SourcedEntity;
export type QuestType = keyof TrackerData["quests"];
export type Recipe = InferOutput<typeof schemas.RecipeSchema>;

export const CRAFTING_STATION_IDS = [
  "blacksmithing",
  "dragon_forge",
  "kitchen",
  "mill",
  "stone_refinery",
  "woodcrafting",
] as const;
export type CraftingStationId = (typeof CRAFTING_STATION_IDS)[number];
export type Spell = TrackerEntity;
/** A chest tier carries no data; its name lives in locale files. */
export type TreasureChestTier = TrackerData["treasureChestTiers"][TreasureChestTierId];

/**
 * Words that tell same-named almanac rows apart, such as the six “Animated Clouds Window” rows.
 * Each is a phrase from the game’s own descriptions, reviewed in
 * `pipeline/src/overrides/item-variants.ts`, and displayed through a `variant_<key>` message.
 */
export const ITEM_VARIANTS = [
  "aqua",
  "black",
  "blue",
  "blue_and_yellow",
  "brown",
  "cherry",
  "chipped",
  "chocolate",
  "cool_toned",
  "cracked",
  "cracked_purple",
  "crossed_tape",
  "cream",
  "dark_brown",
  "dark_wood",
  "double",
  "gold",
  "gold_accents",
  "gray",
  "green",
  "light_brown",
  "lightning",
  "mocha",
  "moon",
  "oak",
  "oak_and_brown",
  "oak_and_green",
  "oak_and_white",
  "off_white",
  "orange",
  "orange_gourd",
  "pink",
  "pink_accents",
  "pink_tinged",
  "plain",
  "purple",
  "purple_blue",
  "purple_blue_and_yellow",
  "purple_framed",
  "raindrop",
  "red",
  "sage",
  "single",
  "sparkly",
  "stone_framed",
  "strawberry",
  "striped_tape",
  "walnut",
  "walnut_and_gold",
  "walnut_and_green",
  "walnut_and_orange",
  "walnut_and_white",
  "warm_toned",
  "white",
  "white_and_blue",
  "white_and_gold",
  "white_and_tan",
  "white_goblet",
  "wood_framed",
  "yellow",
] as const;
export type ItemVariant = (typeof ITEM_VARIANTS)[number];
export const SEASONS = ["fall", "spring", "summer", "winter"] as const;
export type Season = (typeof SEASONS)[number];
export const STORE_UPGRADE_ACTIONS = ["repair"] as const;
export type StoreUpgradeAction = (typeof STORE_UPGRADE_ACTIONS)[number];
export const VILLAGER_RELATIONSHIPS = [
  "married",
  "platonic",
  "proposed",
  "romantic",
  "undecided",
] as const;
export const WEATHERS = ["calm", "heavy_inclement", "inclement", "special"] as const;
export type VillagerRelationship = (typeof VILLAGER_RELATIONSHIPS)[number];
export type Weather = (typeof WEATHERS)[number];
