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

export const toActivityId = idParser<ActivityId>("activity");
export const toAlmanacCategoryId = idParser<AlmanacCategoryId>("almanac category");
export const toAnimalId = idParser<AnimalId>("animal");
export const toAnimalVariantId = idParser<AnimalVariantId>("animal variant");
export const toCosmeticId = idParser<CosmeticId>("cosmetic");
export const toDateId = idParser<DateId>("date");
export const toFestivalId = idParser<FestivalId>("festival");
export const toItemId = idParser<ItemId>("item");
export const toLocationId = idParser<LocationId>("location");
export const toMineSealId = idParser<MineSealId>("mine seal");
export const toMinesBiomeId = idParser<MinesBiomeId>("mines biome");
export const toMonsterId = idParser<MonsterId>("monster");
export const toMountAppearanceId = idParser<MountAppearanceId>("mount appearance");
export const toMuseumWingId = idParser<MuseumWingId>("museum wing");
export const toMuseumWingSetId = idParser<MuseumWingSetId>("museum wing set");
export const toPerkId = idParser<PerkId>("perk");
export const toPetCosmeticSetId = idParser<PetCosmeticSetId>("pet cosmetic set");
export const toPetSkinId = idParser<PetSkinId>("pet skin");
export const toQuestId = idParser<QuestId>("quest");
export const toRecipeId = idParser<RecipeId>("recipe");
export const toSkillId = idParser<SkillId>("skill");
export const toSpellId = idParser<SpellId>("spell");
export const toStationId = idParser<StationId>("station");
export const toStoreId = idParser<StoreId>("store");
export const toTreasureChestTierId = idParser<TreasureChestTierId>("treasure chest tier");
export const toVillagerId = idParser<VillagerId>("villager");
export const toWaterType = idParser<WaterType>("water type");
