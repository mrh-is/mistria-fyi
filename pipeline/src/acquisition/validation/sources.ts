import type { Source } from "#lib/types/acquisition.js";
import { hasKey } from "#lib/utils/record.js";

import type { AcquisitionReferenceKind } from "../reference-index.js";
import { validateAvailability } from "./availability.js";
import type {
  ConditionValidationContext,
  DiagnosticTarget,
  ReferenceTarget,
  VariantValidationContext,
} from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { reference, requireNumber, requireString } from "./fields.js";
import {
  validateSourceAnimalProduct,
  validateSourceArtifactDig,
  validateSourceBaitFish,
  validateSourceCrop,
  validateSourceDive,
  validateSourceMine,
  validateSourceMineFish,
  validateSourceMineFloor,
  validateSourceMinesChest,
  validateSourceMinesDigSite,
  validateSourceMonster,
  validateSourceSecretChest,
  validateSourceTreasureChest,
  validateSourceTree,
} from "./gathering-sources.js";
import { isFiniteNumber, isRecord } from "./json-values.js";
import {
  validateSourceCutscene,
  validateSourceDate,
  validateSourceDateInspiration,
  validateSourceDateInspirationDrop,
  validateSourceDonateItem,
  validateSourceFestival,
  validateSourceFestivalActivity,
  validateSourceLetter,
  validateSourceMuseumDonation,
  validateSourcePerk,
  validateSourcePerkDrop,
  validateSourceProposal,
  validateSourceQuest,
  validateSourceReachDay,
  validateSourceRenown,
  validateSourceSpouseGift,
} from "./progress-sources.js";
import {
  validateSourceArtifactReplicator,
  validateSourceChickenStatue,
  validateSourceEquipment,
  validateSourceHorseStatue,
  validateSourceRecipe,
  validateSourceScrollBundle,
  validateSourceStation,
  validateSourceStore,
  validateSourceUpgrade,
} from "./shop-sources.js";
import { validateVisibility } from "./visibility.js";

const SOURCE_FIELDS = {
  animal_product: ["animalId"],
  artifact_dig: ["locationIds"],
  artifact_replicator: ["originalItemId"],
  bait_fish: ["baitItemIds"],
  breed: [],
  bug_catch: ["locationIds"],
  chicken_statue: [],
  crop: ["greenhouse", "seedItemId"],
  cutscene: ["cutsceneId"],
  date: ["dateId"],
  date_inspiration: ["itemId"],
  date_inspiration_drop: ["activity", "dateId", "locationId"],
  default: [],
  dive: ["waterTypes"],
  donate_item: ["triggerItemId"],
  engagement: [],
  equipment: ["itemId"],
  festival: ["festivalId", "storeId"],
  festival_activity: ["activityId", "festivalId"],
  fish: ["waterTypes"],
  fish_trap: ["baitItemIds"],
  forage: ["locationIds"],
  horse_statue: ["cost", "mountAppearanceId", "questId"],
  letter: ["letterId", "trigger"],
  lost_and_found: [],
  mine: ["biomeId"],
  mine_fish: ["biomeId"],
  mine_floor: ["floor"],
  mines_chest: ["biomeId", "lootGroup", "perkId"],
  mines_dig_site: ["biomeId", "perkId"],
  monster: ["monsterId"],
  monster_feed: ["monsterId"],
  museum_donation: ["setCount", "wingId"],
  perk: ["perkId"],
  perk_drop: ["activity", "perkId"],
  proposal: ["villagerId"],
  quest: ["challengeRecipeId", "choiceId", "questId", "questType", "requestedItemId", "trigger"],
  reach_day: ["festivalId", "triggerDate"],
  recipe: ["recipeId"],
  renown: ["level"],
  ritual_chamber: ["perkId"],
  scroll_bundle: ["bundleItemId", "storeId"],
  secret_chest: ["locationId"],
  ship_item: ["triggerItemId"],
  spouseGift: ["villagerId"],
  station: ["stationId"],
  store: ["storeId"],
  treasure_chest: ["tier"],
  tree: ["saplingItemId"],
  upgrade: ["storeId", "upgradeId"],
  wedding: [],
  wishing_well: ["cost"],
} as const satisfies Record<Source["type"], readonly string[]>;

const SOURCE_DETAIL_FIELDS = ["availability", "cost", "visibility", "weight"];

const validateCommonSourceFields = (
  source: Readonly<Record<string, unknown>>,
  target: ReferenceTarget,
): void => {
  const { diagnostics, fieldPath, targetId } = target;
  if ("availability" in source) {
    validateAvailability(source.availability, {
      ...target,
      active: new Set(),
      fieldPath: `${fieldPath}.availability`,
      source,
    });
  }
  if ("weight" in source && !isFiniteNumber(source.weight)) {
    malformed("Expected a finite number", {
      diagnostics,
      fieldPath: `${fieldPath}.weight`,
      source,
      targetId,
    });
  }
  if ("cost" in source) {
    validateCost(source.cost, { diagnostics, fieldPath: `${fieldPath}.cost`, source, targetId });
  }
  if ("visibility" in source) {
    validateVisibility(source.visibility, {
      ...target,
      active: new Set(),
      fieldPath: `${fieldPath}.visibility`,
      source,
    });
  }
};

const validateCost = (value: unknown, target: DiagnosticTarget): void => {
  if (!isFiniteNumber(value)) {
    malformed("Expected a finite number for cost", target);
  }
};

const validateSourceFields = (
  source: Readonly<Record<string, unknown>>,
  type: keyof typeof SOURCE_FIELDS,
  {
    targetId,
    fieldPath,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "fieldPath" | "targetId">,
): void => {
  const allowedFields = new Set([
    "type",
    ...SOURCE_FIELDS[type],
    ...(type === "chicken_statue" ? ["cost", "unlockCondition"] : []),
    ...(type === "default" ? [] : SOURCE_DETAIL_FIELDS),
  ]);
  for (const field of Object.keys(source)) {
    if (!allowedFields.has(field)) {
      malformed(`Unexpected field for ${type} source`, {
        diagnostics,
        fieldPath: `${fieldPath}.${field}`,
        source,
        targetId,
      });
    }
  }
};

const validateSource = (source: unknown, target: ReferenceTarget): void => {
  const { diagnostics, fieldPath, targetId } = target;
  if (!isRecord(source)) {
    malformed("Expected an acquisition source object", target);
    return;
  }
  if (typeof source.type !== "string" || !hasKey(SOURCE_FIELDS, source.type)) {
    malformed("Expected a known acquisition source type", {
      diagnostics,
      fieldPath: `${fieldPath}.type`,
      source,
      targetId,
    });
    return;
  }

  validateSourceFields(source, source.type, target);

  validateCommonSourceFields(source, target);
  validateVariantFields(source, target);
};

const SOURCE_VALIDATORS = new Map<
  string,
  (source: Readonly<Record<string, unknown>>, context: VariantValidationContext) => void
>([
  ["animal_product", validateSourceAnimalProduct],
  ["artifact_dig", validateSourceArtifactDig],
  ["bug_catch", validateSourceArtifactDig],
  ["forage", validateSourceArtifactDig],
  ["artifact_replicator", validateSourceArtifactReplicator],
  ["bait_fish", validateSourceBaitFish],
  ["fish_trap", validateSourceBaitFish],
  ["chicken_statue", validateSourceChickenStatue],
  ["crop", validateSourceCrop],
  ["date", validateSourceDate],
  ["cutscene", validateSourceCutscene],
  ["date_inspiration", validateSourceDateInspiration],
  ["date_inspiration_drop", validateSourceDateInspirationDrop],
  ["dive", validateSourceDive],
  ["fish", validateSourceDive],
  ["donate_item", validateSourceDonateItem],
  ["ship_item", validateSourceDonateItem],
  ["equipment", validateSourceEquipment],
  ["festival", validateSourceFestival],
  ["festival_activity", validateSourceFestivalActivity],
  ["mine", validateSourceMine],
  ["mine_floor", validateSourceMineFloor],
  ["mine_fish", validateSourceMineFish],
  ["mines_chest", validateSourceMinesChest],
  ["mines_dig_site", validateSourceMinesDigSite],
  ["monster", validateSourceMonster],
  ["monster_feed", validateSourceMonster],
  ["museum_donation", validateSourceMuseumDonation],
  ["perk", validateSourcePerk],
  ["ritual_chamber", validateSourcePerk],
  ["perk_drop", validateSourcePerkDrop],
  ["proposal", validateSourceProposal],
  ["quest", validateSourceQuest],
  ["reach_day", validateSourceReachDay],
  ["letter", validateSourceLetter],
  ["recipe", validateSourceRecipe],
  ["renown", validateSourceRenown],
  ["scroll_bundle", validateSourceScrollBundle],
  ["spouseGift", validateSourceSpouseGift],
  ["station", validateSourceStation],
  ["secret_chest", validateSourceSecretChest],
  ["store", validateSourceStore],
  ["treasure_chest", validateSourceTreasureChest],
  ["tree", validateSourceTree],
  ["upgrade", validateSourceUpgrade],
  ["horse_statue", validateSourceHorseStatue],
]);

const validateCollectedSourceFields = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  const { fieldPath, requiredNumbers, requiredStrings, stringReferences } = target;
  for (const [field, kind] of stringReferences) {
    if (requireString(source, field, { ...target, source })) {
      reference(kind, source[field], { ...target, fieldPath: `${fieldPath}.${field}`, source });
    }
  }
  for (const field of requiredNumbers) {
    requireNumber(source, field, { ...target, source });
  }
  for (const field of requiredStrings) {
    requireString(source, field, { ...target, source });
  }
};

const validateVariantFields = (
  source: Readonly<Record<string, unknown>>,
  target: ReferenceTarget,
): void => {
  const { diagnostics, fieldPath, references, targetId } = target;
  const stringReferences: [string, AcquisitionReferenceKind][] = [];
  const requiredNumbers: string[] = [];
  const requiredStrings: string[] = [];

  if (typeof source.type === "string") {
    SOURCE_VALIDATORS.get(source.type)?.(source, {
      diagnostics,
      fieldPath,
      references,
      requiredNumbers,
      requiredStrings,
      stringReferences,
      targetId,
    });
  }

  validateCollectedSourceFields(source, {
    ...target,
    requiredNumbers,
    requiredStrings,
    stringReferences,
  });
};

export { validateSource };
