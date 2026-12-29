import {
  array,
  boolean,
  brand,
  check,
  finite,
  lazy,
  literal,
  never,
  null_,
  number,
  optional,
  picklist,
  pipe,
  record,
  strictObject,
  strictTuple,
  string,
  tupleWithRest,
  union,
  variant,
} from "valibot";
import type { GenericSchema, ObjectEntries } from "valibot";

import {
  CUTSCENE_SOURCE_IDS,
  DATE_INSPIRATION_DROP_ACTIVITIES,
  UPGRADE_IDS,
} from "./acquisition.js";
import type { AvailabilityCondition, JsonValue } from "./acquisition.js";
import {
  CRAFTING_STATION_IDS,
  ITEM_VARIANTS,
  SEASONS,
  STORE_UPGRADE_ACTIONS,
  WEATHERS,
} from "./tracker-data.js";
import type { VisibilityCondition } from "./visibility.js";

const id = <const Name extends string>(name: Name) => pipe(string(), brand(name));
const finiteNumber = pipe(number(), finite());
const nonEmpty = <Schema extends GenericSchema>(schema: Schema) => tupleWithRest([schema], schema);
const season = picklist(SEASONS);
const weather = picklist(WEATHERS);
const questType = picklist(["cooking", "crown", "fetch", "heart", "mission", "story"]);
const craftingStationId = picklist(CRAFTING_STATION_IDS);

const DaySchema = strictObject({ day: finiteNumber, season });
const LevelRangeSchema = strictObject({ end: finiteNumber, start: finiteNumber });

// Only the recursive edges need explicit types (TypeScript cannot infer a lazy cycle).
// Leaf fields and every nonrecursive entity are inferred directly from their schemas.
const VisibilityLeafSchema = variant("type", [
  strictObject({ type: literal("always") }),
  strictObject({ type: literal("hasUpperFloor") }),
  strictObject({ level: finiteNumber, type: literal("heartLevel"), villagerId: id("VillagerId") }),
  strictObject({ type: literal("isDating") }),
  strictObject({ type: literal("married"), villagerId: id("VillagerId") }),
  strictObject({ floor: finiteNumber, type: literal("mineFloor") }),
  strictObject({ perkId: id("PerkId"), type: literal("perkUnlocked") }),
  strictObject({ questId: id("QuestId"), type: literal("questAvailable") }),
  strictObject({ questId: id("QuestId"), type: literal("questCompleted") }),
  strictObject({ season, type: literal("reachedSeason") }),
  strictObject({ level: finiteNumber, type: literal("renownLevel") }),
  strictObject({ level: finiteNumber, skillId: id("SkillId"), type: literal("skillLevel") }),
  strictObject({ stationId: craftingStationId, type: literal("station") }),
  strictObject({ type: literal("villagerKnown"), villagerId: id("VillagerId") }),
]);
const VisibilitySchema: GenericSchema<unknown, VisibilityCondition> = lazy(() =>
  variant("type", [
    VisibilityLeafSchema,
    strictObject({ conditions: nonEmpty(VisibilitySchema), type: literal("and") }),
    strictObject({ conditions: nonEmpty(VisibilitySchema), type: literal("or") }),
  ]),
);

const JsonValueSchema: GenericSchema<unknown, JsonValue> = lazy(() =>
  union([
    null_(),
    boolean(),
    finiteNumber,
    string(),
    array(JsonValueSchema),
    record(string(), JsonValueSchema),
  ]),
);
const AVAILABILITY_LEAVES = [
  strictObject({ type: literal("always") }),
  strictObject({ level: finiteNumber, type: literal("renownLevel") }),
  strictObject({ dateId: optional(id("DateId")), type: literal("dateUnlocked") }),
  strictObject({
    predicate: string(),
    type: literal("gamePredicate"),
    value: JsonValueSchema,
  }),
  strictObject({ type: literal("hasUpperFloor") }),
  strictObject({ level: finiteNumber, type: literal("heartLevel"), villagerId: id("VillagerId") }),
  strictObject({ type: literal("isDating") }),
  strictObject({ itemId: id("ItemId"), type: literal("itemAcquired") }),
  strictObject({ floor: finiteNumber, type: literal("mineFloor") }),
  strictObject({ perkId: id("PerkId"), type: literal("perkUnlocked") }),
  strictObject({
    questId: id("QuestId"),
    state: picklist(["available", "completed"]),
    type: literal("quest"),
  }),
  strictObject({ season, type: literal("reachedSeason") }),
  strictObject({ seasons: nonEmpty(season), type: literal("season") }),
  strictObject({ level: finiteNumber, skillId: id("SkillId"), type: literal("skillLevel") }),
  strictObject({ end: finiteNumber, start: finiteNumber, type: literal("time") }),
  strictObject({ type: literal("weather"), weathers: array(weather) }),
] as const;
const AvailabilityLeafSchema = variant("type", AVAILABILITY_LEAVES);
const AvailabilitySchema: GenericSchema<unknown, AvailabilityCondition> = lazy(() =>
  variant("type", [
    AvailabilityLeafSchema,
    strictObject({ conditions: nonEmpty(AvailabilitySchema), type: literal("all") }),
    strictObject({ conditions: nonEmpty(AvailabilitySchema), type: literal("any") }),
    strictObject({ condition: AvailabilitySchema, type: literal("not") }),
  ]),
);
const SourceDetailsSchema = strictObject({
  availability: optional(AvailabilitySchema),
  visibility: optional(VisibilitySchema),
});
const source = <const Type extends string, const Entries extends ObjectEntries>(
  type: Type,
  entries: Entries,
) => strictObject({ ...SourceDetailsSchema.entries, ...entries, type: literal(type) });
const DefaultSourceSchema = strictObject({ type: literal("default") });
const LocationIdsSchema = nonEmpty(id("LocationId"));
const WaterTypesSchema = nonEmpty(id("WaterType"));
const SOURCES = [
  source("animal_product", { animalId: optional(id("AnimalId")) }),
  source("artifact_dig", { locationIds: optional(LocationIdsSchema) }),
  source("artifact_replicator", { originalItemId: id("ItemId") }),
  source("bait_fish", { baitItemIds: nonEmpty(id("ItemId")) }),
  source("breed", {}),
  source("bug_catch", { locationIds: optional(LocationIdsSchema) }),
  source("chicken_statue", { cost: finiteNumber }),
  source("chicken_statue", { unlockCondition: literal("breed_all_chicken_tiers") }),
  source("crop", { greenhouse: optional(literal(true)), seedItemId: id("ItemId") }),
  source("cutscene", { cutsceneId: picklist(CUTSCENE_SOURCE_IDS) }),
  source("date", { dateId: id("DateId") }),
  source("date_inspiration", { itemId: id("ItemId") }),
  source("date_inspiration_drop", { activity: literal("mines_chest"), dateId: id("DateId") }),
  source("date_inspiration_drop", {
    activity: picklist(
      DATE_INSPIRATION_DROP_ACTIVITIES.filter((activity) => activity !== "mines_chest"),
    ),
    dateId: id("DateId"),
    locationId: id("LocationId"),
  }),
  DefaultSourceSchema,
  source("dive", { waterTypes: optional(WaterTypesSchema) }),
  source("donate_item", { triggerItemId: id("ItemId") }),
  source("engagement", {}),
  source("equipment", { itemId: id("ItemId") }),
  source("festival", { festivalId: id("FestivalId"), storeId: optional(id("StoreId")) }),
  source("festival_activity", { activityId: id("ActivityId"), festivalId: id("FestivalId") }),
  source("fish", { waterTypes: optional(WaterTypesSchema) }),
  source("fish_trap", { baitItemIds: nonEmpty(id("ItemId")) }),
  source("forage", { locationIds: optional(LocationIdsSchema) }),
  source("horse_statue", { cost: finiteNumber, questId: id("QuestId") }),
  source("horse_statue", { cost: finiteNumber, mountAppearanceId: id("MountAppearanceId") }),
  source("letter", { letterId: string(), trigger: picklist(["birthday", "condition"]) }),
  source("lost_and_found", {}),
  source("mine", { biomeId: id("MinesBiomeId") }),
  source("mine_fish", { biomeId: optional(id("MinesBiomeId")) }),
  source("mine_floor", { floor: finiteNumber }),
  source("mines_chest", {
    biomeId: id("MinesBiomeId"),
    lootGroup: optional(id("DungeonLootGroup")),
    perkId: optional(id("PerkId")),
  }),
  source("mines_dig_site", { biomeId: id("MinesBiomeId"), perkId: id("PerkId") }),
  source("monster", { monsterId: id("MonsterId") }),
  source("monster_feed", { monsterId: id("MonsterId") }),
  source("museum_donation", { setCount: finiteNumber, wingId: id("MuseumWingId") }),
  source("perk", { perkId: id("PerkId") }),
  source("perk_drop", { activity: literal("crop_harvest"), perkId: id("PerkId") }),
  source("proposal", { villagerId: id("VillagerId") }),
  source("quest", {
    challengeRecipeId: optional(id("RecipeId")),
    choiceId: optional(id("DialogueChoiceId")),
    questId: id("QuestId"),
    questType: optional(questType),
    requestedItemId: optional(id("ItemId")),
    trigger: picklist(["completion", "dialogue_choice"]),
  }),
  source("reach_day", {
    triggerDate: strictObject({ ...DaySchema.entries, year: optional(finiteNumber) }),
  }),
  source("recipe", { recipeId: id("RecipeId") }),
  source("renown", { level: finiteNumber }),
  source("ritual_chamber", { perkId: id("PerkId") }),
  source("scroll_bundle", { bundleItemId: id("ItemId"), storeId: id("StoreId") }),
  source("secret_chest", { locationId: id("LocationId") }),
  source("ship_item", { triggerItemId: id("ItemId") }),
  source("spouseGift", { villagerId: id("VillagerId") }),
  source("station", { stationId: id("StationId") }),
  source("store", { storeId: id("StoreId") }),
  source("treasure_chest", { tier: id("TreasureChestTierId") }),
  source("tree", { saplingItemId: id("ItemId") }),
  source("upgrade", { storeId: id("StoreId"), upgradeId: picklist(UPGRADE_IDS) }),
  source("wedding", {}),
  source("wishing_well", { cost: finiteNumber }),
] as const;
const SourceSchema = variant("type", SOURCES);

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
const StoreSchema = strictObject({
  upgradeAction: optional(picklist(STORE_UPGRADE_ACTIONS)),
  visibility: optional(VisibilitySchema),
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
  AvailabilityLeafSchema,
  CookingQuestSchema,
  CosmeticSchema,
  CosmeticSlotMetaSchema,
  DaySchema,
  FestivalSchema,
  FetchQuestSchema,
  HeartLevelChangeSchema,
  HeartQuestSchema,
  ItemSchema,
  LevelRangeSchema,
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
  SourceDetailsSchema,
  SourceSchema,
  StoreSchema,
  StoryQuestSchema,
  TownRankSchema,
  TrackerDataSchema,
  TrackerEntitySchema,
  VillagerSchema,
  VisibilityLeafSchema,
};
