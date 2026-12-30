import { CUTSCENE_SOURCE_IDS, DATE_INSPIRATION_DROP_ACTIVITIES } from "#lib/types/acquisition.js";

import type { DiagnosticTarget, ReferenceTarget, VariantValidationContext } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import {
  optionalNumber,
  optionalReference,
  reference,
  requireNumber,
  requireString,
} from "./fields.js";
import { isRecord } from "./json-values.js";

const validateReachedDay = (
  source: Readonly<Record<string, unknown>>,
  { targetId, fieldPath, diagnostics }: DiagnosticTarget,
): void => {
  if (isRecord(source.triggerDate)) {
    requireNumber(source.triggerDate, "day", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
    requireString(source.triggerDate, "season", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
    optionalNumber(source.triggerDate, "year", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
  } else {
    malformed("Expected a reached date", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
  }
};

const validateTriggeredItem = (
  source: Readonly<Record<string, unknown>>,
  target: ReferenceTarget,
): void => {
  const { fieldPath } = target;
  if (requireString(source, "triggerItemId", { ...target, source })) {
    reference("item", source.triggerItemId, {
      ...target,
      fieldPath: `${fieldPath}.triggerItemId`,
      source,
    });
  }
};

const validateSourceDate = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["dateId", "date"]);
};

const validateSourceCutscene = (
  source: Readonly<Record<string, unknown>>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["cutsceneId", "cutscene"]);
  if (!(CUTSCENE_SOURCE_IDS as readonly unknown[]).includes(source.cutsceneId)) {
    malformed("Expected a reviewed cutscene id", {
      diagnostics,
      fieldPath: `${fieldPath}.cutsceneId`,
      source,
      targetId,
    });
  }
};

const validateSourceDateInspiration = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["itemId", "item"]);
};

const validateSourceDateInspirationDrop = (
  source: Readonly<Record<string, unknown>>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["dateId", "date"]);
  if (!(DATE_INSPIRATION_DROP_ACTIVITIES as readonly unknown[]).includes(source.activity)) {
    malformed("Expected a date inspiration drop activity", {
      diagnostics,
      fieldPath: `${fieldPath}.activity`,
      source,
      targetId,
    });
  } else if (source.activity === "mines_chest") {
    if ("locationId" in source) {
      malformed("A Mines chest drop has no location", {
        diagnostics,
        fieldPath: `${fieldPath}.locationId`,
        source,
        targetId,
      });
    }
  } else {
    stringReferences.push(["locationId", "location"]);
  }
};

const validateSourceDonateItem = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  validateTriggeredItem(source, target);
};

const validateSourceFestival = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  const { stringReferences } = target;
  stringReferences.push(["festivalId", "festival"]);
  optionalReference(source, { field: "storeId", kind: "store" }, target);
};

const validateSourceFestivalActivity = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["activityId", "activity"], ["festivalId", "festival"]);
};

const validateSourceMuseumDonation = (
  _source: Readonly<Record<string, unknown>>,
  { requiredNumbers, stringReferences }: VariantValidationContext,
): void => {
  requiredNumbers.push("setCount");
  stringReferences.push(["wingId", "wing"]);
};

const validateSourcePerk = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["perkId", "perk"]);
};

const validateSourcePerkDrop = (
  source: Readonly<Record<string, unknown>>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["perkId", "perk"]);
  if (source.activity !== "crop_harvest") {
    malformed('Expected "crop_harvest"', {
      diagnostics,
      fieldPath: `${fieldPath}.activity`,
      source,
      targetId,
    });
  }
};

const validateSourceProposal = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["villagerId", "villager"]);
};

const validateSourceQuest = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  const { diagnostics, fieldPath, stringReferences, targetId } = target;
  stringReferences.push(["questId", "quest"]);
  optionalReference(source, { field: "challengeRecipeId", kind: "recipe" }, target);
  optionalReference(source, { field: "choiceId", kind: "dialogueChoice" }, target);
  optionalReference(source, { field: "requestedItemId", kind: "item" }, target);
  optionalReference(source, { field: "questType", kind: "questType" }, target);
  if (source.trigger !== "completion" && source.trigger !== "dialogue_choice") {
    malformed("Expected a quest trigger", {
      diagnostics,
      fieldPath: `${fieldPath}.trigger`,
      source,
      targetId,
    });
  }
};

const validateSourceReachDay = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  if (source.festivalId === undefined) {
    validateReachedDay(source, target);
    return;
  }
  target.stringReferences.push(["festivalId", "festival"]);
};

const validateSourceLetter = (
  source: Readonly<Record<string, unknown>>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["letterId", "letter"]);
  if (source.trigger !== "birthday" && source.trigger !== "condition") {
    malformed("Expected a letter trigger", {
      diagnostics,
      fieldPath: `${fieldPath}.trigger`,
      source,
      targetId,
    });
  }
};

const validateSourceRenown = (
  _source: Readonly<Record<string, unknown>>,
  { requiredNumbers }: VariantValidationContext,
): void => {
  requiredNumbers.push("level");
};

const validateSourceSpouseGift = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["villagerId", "villager"]);
};

export {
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
};
