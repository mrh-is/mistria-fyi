import type { QuestType } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { hasKey } from "#lib/utils/record.js";

import type { AcquisitionReferenceIndex, AcquisitionReferenceKind } from "../reference-index.js";
import { validateAvailability } from "./availability.js";
import type {
  AcquisitionSourceDiagnostic,
  ConditionValidationContext,
  ValidationScope,
} from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { validateEntities } from "./entities.js";
import { reference, requireNumber, requireRecord } from "./fields.js";
import { getDenseJsonArrayValues, isRecord, sortedEntries } from "./json-values.js";

interface QuestValidationTarget extends ValidationScope {
  readonly questId: string;
  readonly questPath: string;
}

type QuestFieldRule =
  | {
      readonly field: string;
      readonly kind: AcquisitionReferenceKind;
      readonly required: boolean;
      readonly type: "reference";
    }
  | { readonly field: string; readonly required: boolean; readonly type: "heartLevelChanges" }
  | { readonly field: string; readonly required: boolean; readonly type: "number" };

/** Per-quest-type fields beyond `sources` & `visibility`, mirroring `QuestTypeMap`. */
const QUEST_FIELDS = {
  cooking: [{ field: "recipeId", kind: "recipe", required: true, type: "reference" }],
  crown: [],
  fetch: [
    { field: "itemId", kind: "item", required: true, type: "reference" },
    { field: "rewardRecipeId", kind: "recipe", required: false, type: "reference" },
    { field: "villager", kind: "villager", required: true, type: "reference" },
  ],
  heart: [
    { field: "heartLevel", required: true, type: "number" },
    { field: "villager", kind: "villager", required: true, type: "reference" },
  ],
  mission: [],
  story: [{ field: "heartLevelChanges", required: false, type: "heartLevelChanges" }],
} as const satisfies Record<QuestType, readonly QuestFieldRule[]>;

const validateHeartLevelChanges = (
  value: unknown,
  { questId, fieldPath }: Readonly<{ fieldPath: string; questId: string }>,
  {
    references,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  const changes = getDenseJsonArrayValues(value);
  if (!changes) {
    malformed("Expected an array of changes", { diagnostics, fieldPath, targetId: questId });
    return;
  }
  const validateChange = (index: number, change: unknown): void => {
    const changePath = `${fieldPath}[${index}]`;
    const changeRecord = requireRecord(change, {
      diagnostics,
      fieldPath: changePath,
      targetId: questId,
    });
    if (!changeRecord) {
      return;
    }
    requireNumber(changeRecord, "level", { diagnostics, fieldPath: changePath, targetId: questId });
    reference("villager", changeRecord.villagerId, {
      diagnostics,
      fieldPath: `${changePath}.villagerId`,
      references,
      targetId: questId,
    });
  };
  for (const [index, change] of changes.entries()) {
    validateChange(index, change);
  }
};

const hasQuestField = (
  quest: Readonly<Record<string, unknown>>,
  rule: QuestFieldRule,
  {
    questId,
    fieldPath,
    diagnostics,
  }: Readonly<{
    diagnostics: Mutable<AcquisitionSourceDiagnostic[]>;
    fieldPath: string;
    questId: string;
  }>,
): boolean => {
  if (!(rule.field in quest)) {
    if (rule.required) {
      malformed("Expected a value", { diagnostics, fieldPath, targetId: questId });
    }
    return false;
  }
  return true;
};

const validateRuleValue = (
  quest: Readonly<Record<string, unknown>>,
  { rule, value }: Readonly<{ rule: QuestFieldRule; value: unknown }>,
  {
    diagnostics,
    fieldPath,
    questId,
    questPath,
    references,
  }: Readonly<{
    diagnostics: Mutable<AcquisitionSourceDiagnostic[]>;
    fieldPath: string;
    questId: string;
    questPath: string;
    references: Readonly<AcquisitionReferenceIndex>;
  }>,
): void => {
  switch (rule.type) {
    case "heartLevelChanges": {
      validateHeartLevelChanges(value, { fieldPath, questId }, { diagnostics, references });
      return;
    }
    case "number": {
      requireNumber(quest, rule.field, { diagnostics, fieldPath: questPath, targetId: questId });
      return;
    }
    case "reference": {
      reference(rule.kind, value, { diagnostics, fieldPath, references, targetId: questId });
    }
  }
};

const validateQuestFields = (
  quest: Readonly<Record<string, unknown>>,
  rules: readonly QuestFieldRule[],
  target: QuestValidationTarget,
): void => {
  const { diagnostics, questId, questPath } = target;
  const validateField = (rule: QuestFieldRule): void => {
    const fieldPath = `${questPath}.${rule.field}`;
    if (!hasQuestField(quest, rule, { diagnostics, fieldPath, questId })) {
      return;
    }
    const value = quest[rule.field];
    validateRuleValue(quest, { rule, value }, { ...target, fieldPath });
  };
  for (const rule of rules) {
    validateField(rule);
  }
};

const validateQuests = (
  quests: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const groups = requireRecord(quests, { diagnostics, fieldPath: "quests", targetId: "quests" });
  if (!groups) {
    return;
  }
  const validateGroup = (questType: string, group: unknown): void => {
    const groupPath = `quests.${questType}`;
    if (!hasKey(QUEST_FIELDS, questType)) {
      malformed("Expected a known quest type", {
        diagnostics,
        fieldPath: groupPath,
        targetId: questType,
      });
      return;
    }
    validateEntities(groupPath, group, { diagnostics, options: { selfKind: "quest" }, references });
    const questRecords = isRecord(group) ? group : {};
    const validateQuest = (questId: string, quest: unknown): void => {
      if (!isRecord(quest)) {
        return;
      }
      if (quest.startCondition !== undefined) {
        validateAvailability(quest.startCondition, {
          active: new Set(),
          diagnostics,
          fieldPath: `${groupPath}.${questId}.startCondition`,
          references,
          source: quest,
          targetId: questId,
        });
      }
      validateQuestFields(quest, QUEST_FIELDS[questType], {
        diagnostics,
        questId,
        questPath: `${groupPath}.${questId}`,
        references,
      });
    };
    for (const [questId, quest] of sortedEntries(questRecords)) {
      validateQuest(questId, quest);
    }
  };
  for (const [questType, group] of sortedEntries(groups)) {
    validateGroup(questType, group);
  }
};

export { validateQuests };
