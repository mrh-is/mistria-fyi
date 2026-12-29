import type { Brand, InferOutput } from "valibot";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

// oxlint-disable-next-line import/no-namespace -- every type below is derived from the schema of the same name
import type * as schemas from "./tracker-data-schema.js";

type AlmanacCategoryId = Brand<"AlmanacCategoryId"> & string;
type AnimalId = Brand<"AnimalId"> & string;
type AnimalVariantId = Brand<"AnimalVariantId"> & string;
type CosmeticId = Brand<"CosmeticId"> & string;
type DateId = Brand<"DateId"> & string;
type FestivalId = Brand<"FestivalId"> & string;
type ItemId = Brand<"ItemId"> & string;
type MinesBiomeId = Brand<"MinesBiomeId"> & string;
type MineSealId = Brand<"MineSealId"> & string;
type MountAppearanceId = Brand<"MountAppearanceId"> & string;
type MuseumWingId = Brand<"MuseumWingId"> & string;
type MuseumWingSetId = Brand<"MuseumWingSetId"> & string;
type PerkId = Brand<"PerkId"> & string;
type PetCosmeticSetId = Brand<"PetCosmeticSetId"> & string;
type PetSkinId = Brand<"PetSkinId"> & string;
type QuestId = Brand<"QuestId"> & string;
type RecipeId = Brand<"RecipeId"> & string;
type SkillId = Brand<"SkillId"> & string;
type SpellId = Brand<"SpellId"> & string;
type StoreId = Brand<"StoreId"> & string;
type TreasureChestTierId = Brand<"TreasureChestTierId"> & string;
type VillagerId = Brand<"VillagerId"> & string;
type AnyId = Brand<string> & string;

/** Schemas are imported only as types: generated data is validated by the pipeline. */
type AlmanacCategory = DeepReadonly<InferOutput<typeof schemas.AlmanacCategorySchema>>;
type AlmanacEntry = DeepReadonly<InferOutput<typeof schemas.AlmanacEntrySchema>>;
type Animal = DeepReadonly<InferOutput<typeof schemas.AnimalSchema>>;
type AnimalVariant = DeepReadonly<InferOutput<typeof schemas.AnimalVariantSchema>>;
type AnimalVariantTier = DeepReadonly<InferOutput<typeof schemas.AnimalVariantTierSchema>>;
type Cosmetic = DeepReadonly<InferOutput<typeof schemas.CosmeticSchema>>;
type Item = DeepReadonly<InferOutput<typeof schemas.ItemSchema>>;
type MinesBiome = DeepReadonly<InferOutput<typeof schemas.MinesBiomeSchema>>;
type MineSeal = DeepReadonly<InferOutput<typeof schemas.MineSealSchema>>;
type Mount = DeepReadonly<InferOutput<typeof schemas.MountSchema>>;
type MuseumWing = DeepReadonly<InferOutput<typeof schemas.MuseumWingSchema>>;
type MuseumWingSet = DeepReadonly<InferOutput<typeof schemas.MuseumWingSetSchema>>;
type PerkTier = DeepReadonly<InferOutput<typeof schemas.PerkTierSchema>>;
type Skill = DeepReadonly<InferOutput<typeof schemas.SkillSchema>>;
type SourcedEntity = DeepReadonly<InferOutput<typeof schemas.SourcedEntitySchema>>;
type StoryQuest = DeepReadonly<InferOutput<typeof schemas.StoryQuestSchema>>;
type TownRank = DeepReadonly<InferOutput<typeof schemas.TownRankSchema>>;
type TrackerData = DeepReadonly<InferOutput<typeof schemas.TrackerDataSchema>>;
type TrackerEntity = DeepReadonly<InferOutput<typeof schemas.TrackerEntitySchema>>;
type Villager = DeepReadonly<InferOutput<typeof schemas.VillagerSchema>>;
type AnimalCosmetic = SourcedEntity;
type CosmeticSlot = Cosmetic["slot"];
type VillagerDate = SourcedEntity;
/** The Mistmare's ride-able skins; names live in the mount locale chunk. */
type MountAppearance = SourcedEntity;
/** A Mistmare perk bought at the Horse Statue; names live in the perks locale chunk. */
type MountPerk = SourcedEntity;
type PetCosmeticSet = SourcedEntity;
type PetSkin = SourcedEntity;
type QuestType = keyof TrackerData["quests"];
type Recipe = DeepReadonly<InferOutput<typeof schemas.RecipeSchema>>;

const CRAFTING_STATION_IDS = [
  "blacksmithing",
  "dragon_forge",
  "kitchen",
  "mill",
  "stone_refinery",
  "woodcrafting",
] as const;
type CraftingStationId = (typeof CRAFTING_STATION_IDS)[number];
type Spell = TrackerEntity;
/** A chest tier carries no data; its name lives in locale files. */
type TreasureChestTier = TrackerData["treasureChestTiers"][TreasureChestTierId];

/**
 * Words that tell same-named almanac rows apart, such as the six “Animated Clouds Window” rows.
 * Each is a phrase from the game’s own descriptions, reviewed in
 * `pipeline/src/overrides/item-variants.ts`, and displayed through a `variant_<key>` message.
 */
const ITEM_VARIANTS = [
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
type ItemVariant = (typeof ITEM_VARIANTS)[number];
const SEASONS = ["fall", "spring", "summer", "winter"] as const;
type Season = (typeof SEASONS)[number];
const STORE_UPGRADE_ACTIONS = ["repair"] as const;
type StoreUpgradeAction = (typeof STORE_UPGRADE_ACTIONS)[number];
const VILLAGER_RELATIONSHIPS = [
  "married",
  "platonic",
  "proposed",
  "romantic",
  "undecided",
] as const;
const WEATHERS = ["calm", "heavy_inclement", "inclement", "special"] as const;
type VillagerRelationship = (typeof VILLAGER_RELATIONSHIPS)[number];
type Weather = (typeof WEATHERS)[number];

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
export {
  CRAFTING_STATION_IDS,
  ITEM_VARIANTS,
  SEASONS,
  STORE_UPGRADE_ACTIONS,
  VILLAGER_RELATIONSHIPS,
  WEATHERS,
};
export type {
  AlmanacCategory,
  AlmanacCategoryId,
  AlmanacEntry,
  Animal,
  AnimalCosmetic,
  AnimalId,
  AnimalVariant,
  AnimalVariantId,
  AnimalVariantTier,
  AnyId,
  Cosmetic,
  CosmeticId,
  CosmeticSlot,
  CraftingStationId,
  DateId,
  FestivalId,
  Item,
  ItemId,
  ItemVariant,
  MinesBiome,
  MinesBiomeId,
  MineSeal,
  MineSealId,
  Mount,
  MountAppearance,
  MountAppearanceId,
  MountPerk,
  MuseumWing,
  MuseumWingId,
  MuseumWingSet,
  MuseumWingSetId,
  PerkId,
  PerkTier,
  PetCosmeticSet,
  PetCosmeticSetId,
  PetSkin,
  PetSkinId,
  QuestId,
  QuestType,
  Recipe,
  RecipeId,
  Season,
  Skill,
  SkillId,
  SourcedEntity,
  Spell,
  SpellId,
  StoreId,
  StoreUpgradeAction,
  StoryQuest,
  TownRank,
  TrackerData,
  TrackerEntity,
  TreasureChestTier,
  TreasureChestTierId,
  Villager,
  VillagerDate,
  VillagerId,
  VillagerRelationship,
  Weather,
};
