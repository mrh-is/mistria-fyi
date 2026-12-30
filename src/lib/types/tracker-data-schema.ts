import {
  array,
  check,
  literal,
  never,
  optional,
  picklist,
  pipe,
  record,
  strictObject,
  strictTuple,
  string,
  variant,
} from "valibot";

import { AvailabilitySchema, VisibilitySchema } from "./tracker-data-schema/conditions.js";
import {
  DaySchema,
  LevelRangeSchema,
  craftingStationId,
  finiteNumber,
  id,
  nonEmpty,
  questType,
} from "./tracker-data-schema/fields.js";
import { DefaultSourceSchema, SourceSchema, source } from "./tracker-data-schema/sources.js";
import { CRAFTING_STATION_IDS, ITEM_VARIANTS, STORE_UPGRADE_ACTIONS } from "./tracker-data.js";

/** Quests and spells may have no source; the other tracked entities require at least one. */
const TrackerEntitySchema = strictObject({
  sources: array(SourceSchema),
  visibility: optional(VisibilitySchema),
});

const SourcedEntitySchema = strictObject({
  ...TrackerEntitySchema.entries,
  sources: nonEmpty(SourceSchema),
});

const RecipeSchema = strictObject({
  ...SourcedEntitySchema.entries,
  stationId: craftingStationId,
});

/** Labels resolve through getName("ui", id, locale), so categories store no name. */
const AlmanacEntrySchema = strictObject({
  itemIds: array(id("ItemId")),
  recipeId: optional(id("RecipeId")),
  /** Tells this row apart from same-named rows in its category; absent when no name differs. */
  variant: optional(picklist(ITEM_VARIANTS)),
});

const AlmanacCategorySchema = strictObject({
  items: array(AlmanacEntrySchema),
  visibility: optional(VisibilitySchema),
});

const AnimalVariantSchema = strictObject({
  source: variant("type", [source("breed", {}), DefaultSourceSchema]),
});

const AnimalVariantTierSchema = record(id("AnimalVariantId"), AnimalVariantSchema);

const AnimalSchema = strictObject({
  cosmetics: record(id("CosmeticId"), SourcedEntitySchema),
  variantTiers: array(AnimalVariantTierSchema),
  visibility: optional(VisibilitySchema),
});

const cosmeticSlot = picklist([
  "back",
  "bottom",
  "eyes",
  "face_gear",
  "facial_hair",
  "feet",
  "hair",
  "head_gear",
  "skin",
  "top",
]);

const CosmeticSchema = strictObject({
  ...SourcedEntitySchema.entries,
  /** A ui/character_customization.toml section; the wardrobe menu's slot. */
  slot: cosmeticSlot,
  /** A ui_sub_category key; its label lives in the cosmetics/subcategories locale chunk. */
  subCategory: string(),
});

const CosmeticSlotMetaSchema = strictObject({ subCategories: array(string()) });

const FestivalSchema = strictObject({ date: DaySchema });

const HeartLevelChangeSchema = strictObject({
  level: finiteNumber,
  villagerId: id("VillagerId"),
});

const QuestEntitySchema = strictObject({
  ...TrackerEntitySchema.entries,
  /** What must be true before the quest can start. Absent means unconstrained. */
  startCondition: optional(AvailabilitySchema),
});

const CookingQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  recipeId: id("RecipeId"),
});

const FetchQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  itemId: id("ItemId"),
  rewardRecipeId: optional(id("RecipeId")),
  villager: id("VillagerId"),
});

const HeartQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  heartLevel: finiteNumber,
  villager: id("VillagerId"),
});

const StoryQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  heartLevelChanges: optional(array(HeartLevelChangeSchema)),
  /** Completion threshold for native Reach Town Rank quests, validated against townRanks. */
  townRankLevel: optional(finiteNumber),
});

const RecipeIdsSchema = array(id("RecipeId"));

const ItemSchema = strictObject({
  ...SourcedEntitySchema.entries,
  category: string(),
  /** Fixed grants from native set_unlock tags; absent for runtime-target scrolls. */
  recipeUnlocks: optional(RecipeIdsSchema),
});

const MinesBiomeSchema = strictObject({
  floors: LevelRangeSchema,
  id: id("MinesBiomeId"),
});

/** A seal on a mine floor. Completing `questId` opens the way down; `stage` is where it's offered. */
const MineSealSchema = strictObject({
  floor: finiteNumber,
  id: id("MineSealId"),
  questId: id("QuestId"),
  stage: finiteNumber,
});

const MountSchema = strictObject({
  appearances: record(id("MountAppearanceId"), SourcedEntitySchema),
  perks: record(id("PerkId"), SourcedEntitySchema),
});

const MuseumWingSetSchema = strictObject({ items: array(id("ItemId")) });

const MuseumWingSchema = strictObject({
  sets: record(id("MuseumWingSetId"), MuseumWingSetSchema),
});

const emptyEntry = record(string(), never());

const PerkTierSchema = record(id("PerkId"), emptyEntry);

const SkillSchema = strictObject({
  perkTiers: strictTuple([
    PerkTierSchema,
    PerkTierSchema,
    PerkTierSchema,
    PerkTierSchema,
    PerkTierSchema,
  ]),
});

const StoreGateSchema = strictObject({ questId: id("QuestId"), type: literal("questCompleted") });

const StoreSchema = strictObject({
  upgradeAction: optional(picklist(STORE_UPGRADE_ACTIONS)),
  visibility: optional(StoreGateSchema),
});

const TownRankSchema = strictObject({ levels: LevelRangeSchema });

const RenownRewardSchema = variant("type", [
  strictObject({ amount: finiteNumber, type: literal("money") }),
  strictObject({ itemId: id("ItemId"), type: literal("item") }),
  strictObject({ cosmeticId: id("CosmeticId"), type: literal("cosmetic") }),
]);

const VillagerSchema = strictObject({
  // Player-facing names live in per-locale chunks; strictObject rejects untranslated names here.
  birthday: DaySchema,
  dateable: optional(literal(true)),
  visibility: optional(VisibilitySchema),
});

const MonsterSchema = strictObject({ biomes: nonEmpty(id("MinesBiomeId")) });

const MinesSchema = strictObject({
  /** In floor order. */
  biomes: array(MinesBiomeSchema),
  monsters: record(id("MonsterId"), MonsterSchema),
  /** In floor order. */
  seals: array(MineSealSchema),
  spells: record(id("SpellId"), TrackerEntitySchema),
});

const PetsSchema = strictObject({
  cosmetics: record(id("PetCosmeticSetId"), SourcedEntitySchema),
  skins: record(id("PetSkinId"), SourcedEntitySchema),
});

const QuestsSchema = strictObject({
  cooking: record(id("QuestId"), CookingQuestSchema),
  crown: record(id("QuestId"), QuestEntitySchema),
  fetch: record(id("QuestId"), FetchQuestSchema),
  heart: record(id("QuestId"), HeartQuestSchema),
  mission: record(id("QuestId"), QuestEntitySchema),
  story: record(id("QuestId"), StoryQuestSchema),
});

const StationSchema = strictObject({ unlockQuestId: optional(id("QuestId")) });

const questId = id("QuestId");

/** The generated JSON contract. Runtime imports belong to the pipeline, never the client loader. */
const TrackerDataSchema = strictObject({
  almanac: record(id("AlmanacCategoryId"), AlmanacCategorySchema),
  animals: record(id("AnimalId"), AnimalSchema),
  categoryVisibility: record(questType, VisibilitySchema),
  /** Wardrobe slots and subcategories retain the game's menu order. */
  cosmeticSlots: record(cosmeticSlot, CosmeticSlotMetaSchema),
  cosmetics: record(id("CosmeticId"), CosmeticSchema),
  dates: record(id("DateId"), SourcedEntitySchema),
  festivals: record(id("FestivalId"), FestivalSchema),
  items: record(id("ItemId"), ItemSchema),
  mines: MinesSchema,
  mount: MountSchema,
  museum: record(id("MuseumWingId"), MuseumWingSchema),
  perkTierLevels: strictTuple([
    finiteNumber,
    finiteNumber,
    finiteNumber,
    finiteNumber,
    finiteNumber,
  ]),
  pets: PetsSchema,
  pregnancyQuestByVillager: record(id("VillagerId"), optional(questId)),
  questOrder: record(questType, array(questId)),
  quests: QuestsSchema,
  recipes: record(id("RecipeId"), RecipeSchema),
  renown: strictObject({
    /** Ordered by level. Index 0 is level 1. */
    rewards: array(RenownRewardSchema),
    townRanks: array(TownRankSchema),
  }),
  skills: record(id("SkillId"), SkillSchema),
  stations: pipe(
    record(craftingStationId, StationSchema),
    check(
      (stations) => CRAFTING_STATION_IDS.every((stationId) => Object.hasOwn(stations, stationId)),
      "Missing crafting station",
    ),
  ),
  stores: record(id("StoreId"), StoreSchema),
  treasureChestTiers: record(id("TreasureChestTierId"), emptyEntry),
  version: string(),
  villagers: record(id("VillagerId"), VillagerSchema),
});

export {
  AlmanacCategorySchema,
  AlmanacEntrySchema,
  AnimalSchema,
  AnimalVariantSchema,
  AnimalVariantTierSchema,
  CookingQuestSchema,
  CosmeticSchema,
  CosmeticSlotMetaSchema,
  FestivalSchema,
  FetchQuestSchema,
  HeartLevelChangeSchema,
  HeartQuestSchema,
  ItemSchema,
  MinesBiomeSchema,
  MineSealSchema,
  MountSchema,
  MuseumWingSchema,
  MuseumWingSetSchema,
  PerkTierSchema,
  QuestEntitySchema,
  RecipeSchema,
  SkillSchema,
  SourcedEntitySchema,
  StoreSchema,
  StoryQuestSchema,
  TownRankSchema,
  TrackerDataSchema,
  TrackerEntitySchema,
  VillagerSchema,
};
