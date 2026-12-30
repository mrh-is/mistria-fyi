import type {
  ActivityId,
  LocationId,
  MonsterId,
  StationId,
  WaterType,
} from "#lib/types/acquisition.js";
import type {
  AlmanacCategoryId,
  AnimalId,
  AnimalVariantId,
  AnyId,
  CosmeticId,
  DateId,
  FestivalId,
  ItemId,
  MineSealId,
  MinesBiomeId,
  MountAppearanceId,
  MuseumWingId,
  MuseumWingSetId,
  PerkId,
  PetCosmeticSetId,
  PetSkinId,
  QuestId,
  RecipeId,
  SkillId,
  SpellId,
  StoreId,
  TreasureChestTierId,
  VillagerId,
} from "#lib/types/tracker-data.js";

import { describeLocation } from "./data-shapes.js";
import type { SourceFieldLocation } from "./data-shapes.js";

/**
 * Makes the function that turns a game-data value into one kind of ID. It throws on anything but a
 * nonempty string. It doesn't check that the entity exists: `validateSources` & the tracker data
 * schema do that once every entity is extracted. Pass `context` to name the field in the error.
 */
const idParser =
  <Id extends AnyId | WaterType>(kind: string) =>
  (value: unknown, context?: SourceFieldLocation): Id => {
    if (typeof value !== "string" || value === "") {
      const where = context ? ` for ${describeLocation(context)}` : "";
      throw new TypeError(`Expected ${kind} ID${where}, got ${JSON.stringify(value)}`);
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a brand exists only in types, so any nonempty string can carry it
    return value as Id;
  };

const toActivityId = idParser<ActivityId>("activity");
const toAlmanacCategoryId = idParser<AlmanacCategoryId>("almanac category");
const toAnimalId = idParser<AnimalId>("animal");
const toAnimalVariantId = idParser<AnimalVariantId>("animal variant");
const toCosmeticId = idParser<CosmeticId>("cosmetic");
const toDateId = idParser<DateId>("date");
const toFestivalId = idParser<FestivalId>("festival");
const toItemId = idParser<ItemId>("item");
const toLocationId = idParser<LocationId>("location");
const toMineSealId = idParser<MineSealId>("mine seal");
const toMinesBiomeId = idParser<MinesBiomeId>("mines biome");
const toMonsterId = idParser<MonsterId>("monster");
const toMountAppearanceId = idParser<MountAppearanceId>("mount appearance");
const toMuseumWingId = idParser<MuseumWingId>("museum wing");
const toMuseumWingSetId = idParser<MuseumWingSetId>("museum wing set");
const toPerkId = idParser<PerkId>("perk");
const toPetCosmeticSetId = idParser<PetCosmeticSetId>("pet cosmetic set");
const toPetSkinId = idParser<PetSkinId>("pet skin");
const toQuestId = idParser<QuestId>("quest");
const toRecipeId = idParser<RecipeId>("recipe");
const toSkillId = idParser<SkillId>("skill");
const toSpellId = idParser<SpellId>("spell");
const toStationId = idParser<StationId>("station");
const toStoreId = idParser<StoreId>("store");
const toTreasureChestTierId = idParser<TreasureChestTierId>("treasure chest tier");
const toVillagerId = idParser<VillagerId>("villager");
const toWaterType = idParser<WaterType>("water type");

export {
  toActivityId,
  toAlmanacCategoryId,
  toAnimalId,
  toAnimalVariantId,
  toCosmeticId,
  toDateId,
  toFestivalId,
  toItemId,
  toLocationId,
  toMinesBiomeId,
  toMineSealId,
  toMonsterId,
  toMountAppearanceId,
  toMuseumWingId,
  toMuseumWingSetId,
  toPerkId,
  toPetCosmeticSetId,
  toPetSkinId,
  toQuestId,
  toRecipeId,
  toSkillId,
  toSpellId,
  toStationId,
  toStoreId,
  toTreasureChestTierId,
  toVillagerId,
  toWaterType,
};
