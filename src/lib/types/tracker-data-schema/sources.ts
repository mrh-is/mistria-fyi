import { literal, optional, picklist, strictObject, string, variant } from "valibot";
import type { ObjectEntries } from "valibot";

import {
  CUTSCENE_SOURCE_IDS,
  DATE_INSPIRATION_DROP_ACTIVITIES,
  UPGRADE_IDS,
} from "../acquisition.js";
import { AvailabilitySchema, VisibilitySchema } from "./conditions.js";
import { DaySchema, finiteNumber, id, nonEmpty, questType } from "./fields.js";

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
  source("reach_day", { festivalId: id("FestivalId") }),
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

export { DefaultSourceSchema, source, SourceDetailsSchema, SourceSchema };
