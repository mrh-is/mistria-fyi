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

import {
  CUTSCENE_SOURCE_IDS,
  DATE_INSPIRATION_DROP_ACTIVITIES,
  UPGRADE_IDS,
} from "./acquisition.js";
import {
  CRAFTING_STATION_IDS,
  ITEM_VARIANTS,
  SEASONS,
  STORE_UPGRADE_ACTIONS,
  WEATHERS,
} from "./tracker-data.js";

import type { GenericSchema, ObjectEntries } from "valibot";

import type { AvailabilityCondition, JsonValue } from "./acquisition.js";
import type { VisibilityCondition } from "./visibility.js";

const id = <const Name extends string>(name: Name) => pipe(string(), brand(name));
const finiteNumber = pipe(number(), finite());
const nonEmpty = <T extends GenericSchema>(schema: T) => tupleWithRest([schema], schema);
const season = picklist(SEASONS);
const weather = picklist(WEATHERS);
const questType = picklist(["cooking", "crown", "fetch", "heart", "mission", "story"]);
const craftingStationId = picklist(CRAFTING_STATION_IDS);

export const DaySchema = strictObject({ day: finiteNumber, season });
export const LevelRangeSchema = strictObject({ start: finiteNumber, end: finiteNumber });

// Only the recursive edges need explicit types (TypeScript cannot infer a lazy cycle).
// Leaf fields and every nonrecursive entity are inferred directly from their schemas.
export const VisibilityLeafSchema = variant("type", [
  strictObject({ type: literal("always") }),
  strictObject({ type: literal("hasUpperFloor") }),
  strictObject({ type: literal("heartLevel"), level: finiteNumber, villagerId: id("VillagerId") }),
  strictObject({ type: literal("isDating") }),
  strictObject({ type: literal("married"), villagerId: id("VillagerId") }),
  strictObject({ type: literal("mineFloor"), floor: finiteNumber }),
  strictObject({ type: literal("perkUnlocked"), perkId: id("PerkId") }),
  strictObject({ type: literal("questAvailable"), questId: id("QuestId") }),
  strictObject({ type: literal("questCompleted"), questId: id("QuestId") }),
  strictObject({ type: literal("reachedSeason"), season }),
  strictObject({ type: literal("renownLevel"), level: finiteNumber }),
  strictObject({ type: literal("skillLevel"), level: finiteNumber, skillId: id("SkillId") }),
  strictObject({ type: literal("station"), stationId: craftingStationId }),
  strictObject({ type: literal("villagerKnown"), villagerId: id("VillagerId") }),
]);
const VisibilitySchema: GenericSchema<unknown, VisibilityCondition> = lazy(() =>
  variant("type", [
    VisibilityLeafSchema,
    strictObject({ type: literal("and"), conditions: nonEmpty(VisibilitySchema) }),
    strictObject({ type: literal("or"), conditions: nonEmpty(VisibilitySchema) }),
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
export const AvailabilityLeafSchema = variant("type", [
  strictObject({ type: literal("always") }),
  strictObject({ type: literal("renownLevel"), level: finiteNumber }),
  strictObject({ type: literal("dateUnlocked"), dateId: optional(id("DateId")) }),
  strictObject({
    type: literal("gamePredicate"),
    predicate: string(),
    value: JsonValueSchema,
  }),
  strictObject({ type: literal("hasUpperFloor") }),
  strictObject({ type: literal("heartLevel"), level: finiteNumber, villagerId: id("VillagerId") }),
  strictObject({ type: literal("isDating") }),
  strictObject({ type: literal("itemAcquired"), itemId: id("ItemId") }),
  strictObject({ type: literal("mineFloor"), floor: finiteNumber }),
  strictObject({ type: literal("perkUnlocked"), perkId: id("PerkId") }),
  strictObject({
    type: literal("quest"),
    questId: id("QuestId"),
    state: picklist(["available", "completed"]),
  }),
  strictObject({ type: literal("reachedSeason"), season }),
  strictObject({ type: literal("season"), seasons: nonEmpty(season) }),
  strictObject({ type: literal("skillLevel"), level: finiteNumber, skillId: id("SkillId") }),
  strictObject({ type: literal("time"), start: finiteNumber, end: finiteNumber }),
  strictObject({ type: literal("weather"), weathers: array(weather) }),
]);
const AvailabilitySchema: GenericSchema<unknown, AvailabilityCondition> = lazy(() =>
  variant("type", [
    AvailabilityLeafSchema,
    strictObject({ type: literal("all"), conditions: nonEmpty(AvailabilitySchema) }),
    strictObject({ type: literal("any"), conditions: nonEmpty(AvailabilitySchema) }),
    strictObject({ type: literal("not"), condition: AvailabilitySchema }),
  ]),
);
export const SourceDetailsSchema = strictObject({
  availability: optional(AvailabilitySchema),
  visibility: optional(VisibilitySchema),
});
const source = <const Type extends string, const Entries extends ObjectEntries>(
  type: Type,
  entries: Entries,
) => strictObject({ ...SourceDetailsSchema.entries, ...entries, type: literal(type) });
export const SourceSchema = variant("type", [
  source("animal_product", { animalId: optional(id("AnimalId")) }),
  source("artifact_dig", { locationIds: optional(nonEmpty(id("LocationId"))) }),
  source("artifact_replicator", { originalItemId: id("ItemId") }),
  source("bait_fish", { baitItemIds: nonEmpty(id("ItemId")) }),
  source("breed", {}),
  source("bug_catch", { locationIds: optional(nonEmpty(id("LocationId"))) }),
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
  strictObject({ type: literal("default") }),
  source("dive", { waterTypes: optional(nonEmpty(id("WaterType"))) }),
  source("donate_item", { triggerItemId: id("ItemId") }),
  source("engagement", {}),
  source("equipment", { itemId: id("ItemId") }),
  source("festival", { festivalId: id("FestivalId"), storeId: optional(id("StoreId")) }),
  source("festival_activity", { activityId: id("ActivityId"), festivalId: id("FestivalId") }),
  source("fish", { waterTypes: optional(nonEmpty(id("WaterType"))) }),
  source("fish_trap", { baitItemIds: nonEmpty(id("ItemId")) }),
  source("forage", { locationIds: optional(nonEmpty(id("LocationId"))) }),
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
]);

/** Quests and spells may have no source; the other tracked entities require at least one. */
export const TrackerEntitySchema = strictObject({
  sources: array(SourceSchema),
  visibility: optional(VisibilitySchema),
});
export const SourcedEntitySchema = strictObject({
  ...TrackerEntitySchema.entries,
  sources: nonEmpty(SourceSchema),
});
export const RecipeSchema = strictObject({
  ...SourcedEntitySchema.entries,
  stationId: craftingStationId,
});
/** Labels resolve through getName("ui", id, locale), so categories store no name. */
export const AlmanacEntrySchema = strictObject({
  itemIds: array(id("ItemId")),
  recipeId: optional(id("RecipeId")),
  /** Tells this row apart from same-named rows in its category; absent when no name differs. */
  variant: optional(picklist(ITEM_VARIANTS)),
});
export const AlmanacCategorySchema = strictObject({
  items: array(AlmanacEntrySchema),
  visibility: optional(VisibilitySchema),
});
export const AnimalVariantSchema = strictObject({
  source: variant("type", [source("breed", {}), strictObject({ type: literal("default") })]),
});
export const AnimalVariantTierSchema = record(id("AnimalVariantId"), AnimalVariantSchema);
export const AnimalSchema = strictObject({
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
export const CosmeticSchema = strictObject({
  ...SourcedEntitySchema.entries,
  /** A ui/character_customization.toml section; the wardrobe menu's slot. */
  slot: cosmeticSlot,
  /** A ui_sub_category key; its label lives in the cosmetics/subcategories locale chunk. */
  subCategory: string(),
});
export const CosmeticSlotMetaSchema = strictObject({ subCategories: array(string()) });
export const FestivalSchema = strictObject({ date: DaySchema });
export const HeartLevelChangeSchema = strictObject({
  level: finiteNumber,
  villagerId: id("VillagerId"),
});
export const QuestEntitySchema = strictObject({
  ...TrackerEntitySchema.entries,
  /** What must be true before the quest can start. Absent means unconstrained. */
  startCondition: optional(AvailabilitySchema),
});
export const CookingQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  recipeId: id("RecipeId"),
});
export const FetchQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  itemId: id("ItemId"),
  rewardRecipeId: optional(id("RecipeId")),
  villager: id("VillagerId"),
});
export const HeartQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  heartLevel: finiteNumber,
  villager: id("VillagerId"),
});
export const StoryQuestSchema = strictObject({
  ...QuestEntitySchema.entries,
  heartLevelChanges: optional(array(HeartLevelChangeSchema)),
  /** Completion threshold for native Reach Town Rank quests, validated against townRanks. */
  townRankLevel: optional(finiteNumber),
});
export const ItemSchema = strictObject({
  ...SourcedEntitySchema.entries,
  category: string(),
  /** Fixed grants from native set_unlock tags; absent for runtime-target scrolls. */
  recipeUnlocks: optional(array(id("RecipeId"))),
});
export const MinesBiomeSchema = strictObject({
  floors: LevelRangeSchema,
  id: id("MinesBiomeId"),
});

/** A seal on a mine floor. Completing `questId` opens the way down; `stage` is where it's offered. */
export const MineSealSchema = strictObject({
  floor: finiteNumber,
  id: id("MineSealId"),
  questId: id("QuestId"),
  stage: finiteNumber,
});
export const MountSchema = strictObject({
  appearances: record(id("MountAppearanceId"), SourcedEntitySchema),
  perks: record(id("PerkId"), SourcedEntitySchema),
});
export const MuseumWingSetSchema = strictObject({ items: array(id("ItemId")) });
export const MuseumWingSchema = strictObject({
  sets: record(id("MuseumWingSetId"), MuseumWingSetSchema),
});
const emptyEntry = record(string(), never());
export const PerkTierSchema = record(id("PerkId"), emptyEntry);
export const SkillSchema = strictObject({
  perkTiers: strictTuple([
    PerkTierSchema,
    PerkTierSchema,
    PerkTierSchema,
    PerkTierSchema,
    PerkTierSchema,
  ]),
});
export const StoreSchema = strictObject({
  upgradeAction: optional(picklist(STORE_UPGRADE_ACTIONS)),
  visibility: optional(VisibilitySchema),
});
export const TownRankSchema = strictObject({ levels: LevelRangeSchema });
const RenownRewardSchema = variant("type", [
  strictObject({ type: literal("money"), amount: finiteNumber }),
  strictObject({ type: literal("item"), itemId: id("ItemId") }),
  strictObject({ type: literal("cosmetic"), cosmeticId: id("CosmeticId") }),
]);
export const VillagerSchema = strictObject({
  // Player-facing names live in per-locale chunks; strictObject rejects untranslated names here.
  birthday: DaySchema,
  dateable: optional(literal(true)),
  visibility: optional(VisibilitySchema),
});

/** The generated JSON contract. Runtime imports belong to the pipeline, never the client loader. */
export const TrackerDataSchema = strictObject({
  almanac: record(id("AlmanacCategoryId"), AlmanacCategorySchema),
  animals: record(id("AnimalId"), AnimalSchema),
  categoryVisibility: record(questType, VisibilitySchema),
  cosmetics: record(id("CosmeticId"), CosmeticSchema),
  /** Wardrobe slots and subcategories retain the game's menu order. */
  cosmeticSlots: record(cosmeticSlot, CosmeticSlotMetaSchema),
  dates: record(id("DateId"), SourcedEntitySchema),
  festivals: record(id("FestivalId"), FestivalSchema),
  items: record(id("ItemId"), ItemSchema),
  mines: strictObject({
    /** In floor order. */
    biomes: array(MinesBiomeSchema),
    monsters: record(id("MonsterId"), strictObject({ biomes: nonEmpty(id("MinesBiomeId")) })),
    /** In floor order. */
    seals: array(MineSealSchema),
    spells: record(id("SpellId"), TrackerEntitySchema),
  }),
  mount: MountSchema,
  museum: record(id("MuseumWingId"), MuseumWingSchema),
  perkTierLevels: strictTuple([
    finiteNumber,
    finiteNumber,
    finiteNumber,
    finiteNumber,
    finiteNumber,
  ]),
  pets: strictObject({
    cosmetics: record(id("PetCosmeticSetId"), SourcedEntitySchema),
    skins: record(id("PetSkinId"), SourcedEntitySchema),
  }),
  pregnancyQuestByVillager: record(id("VillagerId"), optional(id("QuestId"))),
  questOrder: record(questType, array(id("QuestId"))),
  quests: strictObject({
    cooking: record(id("QuestId"), CookingQuestSchema),
    crown: record(id("QuestId"), QuestEntitySchema),
    fetch: record(id("QuestId"), FetchQuestSchema),
    heart: record(id("QuestId"), HeartQuestSchema),
    mission: record(id("QuestId"), QuestEntitySchema),
    story: record(id("QuestId"), StoryQuestSchema),
  }),
  recipes: record(id("RecipeId"), RecipeSchema),
  renown: strictObject({
    /** Ordered by level. Index 0 is level 1. */
    rewards: array(RenownRewardSchema),
    townRanks: array(TownRankSchema),
  }),
  skills: record(id("SkillId"), SkillSchema),
  stations: pipe(
    record(craftingStationId, strictObject({ unlockQuestId: optional(id("QuestId")) })),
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
