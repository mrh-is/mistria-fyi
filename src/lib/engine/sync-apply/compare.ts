import { trackerData } from "#lib/data/index.js";
import type { QuestType } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import type { SaveExtraction } from "../import-save/extraction.js";
import type { FactKind } from "../progress-fields.js";
import { PROGRESS_FIELDS, PROGRESS_FIELD_SPECS, fieldFactKind } from "../progress-fields.js";
import { holdsGuess, progressFacts, resolutionHolds } from "../provenance.js";
import type { ProgressHistory } from "../provenance.js";
import { factRank } from "../save-progress.js";
import type {
  AskReason,
  Comparison,
  ComparisonContext,
  SyncDifference,
  SyncDirection,
  SyncField,
  SyncState,
} from "./contract.js";
import { fieldKeys, ownEntry } from "./entries.js";
import { isHouseholdFact, preserveHouseholdResolutions, settleHousehold } from "./household.js";
import { POLICY_TABLE, settleRule } from "./policy.js";

/** “More than a handful” of removals in one bundle asks first. */
const REMOVAL_HANDFUL = 5;

/**
 * Quest kinds whose states a complete save may lower, because the game lists every completion. In
 * v1.0.8 `QuestLog.complete` is the only way into `completed_quests` & the only way out of
 * `active_quests` for every kind the tracker follows, & a late-game save's
 * `quest_<id>_complete` facts match its list for every kind. Rank quests older saves passed before
 * they existed are recovered from renown at extraction. Mark a kind `false` if a game update
 * records its completions elsewhere: its quests then only ever advance.
 */
const QUEST_KINDS_LISTED_AS_COMPLETED: Readonly<Record<QuestType, boolean>> = {
  cooking: true,
  crown: true,
  fetch: true,
  heart: true,
  mission: true,
  story: true,
};

const QUEST_KIND = new Map<string, QuestType>(
  recordKeys(trackerData.quests).flatMap((kind) =>
    recordKeys(trackerData.quests[kind]).map((id): [string, QuestType] => [id, kind]),
  ),
);

interface ComparedField {
  readonly complete: boolean;
  readonly field: SyncField;
  readonly kind: FactKind;
  readonly save: ReadonlyMap<string, string>;
}

const compare = (base: SyncState, extraction: SaveExtraction): Comparison => {
  const { history, progress } = base;
  const playtime = extraction.identity.playtime.value;
  const context: ComparisonContext = {
    comparison: { differences: [], promotions: [], settled: [] },
    history,
    // A household “keep mine” lapses when any fact it covered changes its save value, even to local.
    lapsedHouseholdFacts: new Set(),
    local: progressFacts(progress),
    playtime,
    resolved: Object.keys(history.resolutions),
  };
  for (const field of PROGRESS_FIELDS) {
    compareField(field, extraction, context);
  }
  guardAgainstManyRemovals(context.comparison);
  preserveHouseholdResolutions(context);
  settleHousehold(base, context.comparison.differences);
  return context.comparison;
};

const compareField = (
  field: SyncField,
  extraction: SaveExtraction,
  context: ComparisonContext,
): void => {
  const { history, local, resolved } = context;
  const extracted = extraction.fields[field];
  if (extracted.value === undefined) {
    return;
  }
  const kind = fieldFactKind(PROGRESS_FIELD_SPECS[field]);
  const save = progressFacts({ [field]: extracted.value });
  const complete = extracted.completeness === "complete";
  // A complete field speaks for every fact it holds; an unknown one only for what it lists.
  // A complete field also settles “keep mine” for facts at their default on both sides.
  const keys = new Set([
    ...save.keys(),
    ...(complete
      ? [
          ...fieldKeys(local.keys(), field),
          ...fieldKeys(resolved, field),
          ...fieldKeys(Object.keys(history.provenance), field),
        ]
      : []),
  ]);
  for (const key of keys) {
    compareFact(key, { complete, field, kind, save }, context);
  }
};

const compareFact = (
  key: string,
  { complete, field, kind, save }: ComparedField,
  context: ComparisonContext,
): void => {
  const { comparison, history, local, playtime } = context;
  const [, id] = key.split("/");
  const [localValue, saveValue] = [local.get(key), save.get(key)];
  const resolution = ownEntry(history.resolutions, key);
  const provenance = ownEntry(history.provenance, key);
  const household = isHouseholdFact(field, id);
  if (localValue === saveValue) {
    settleAgreement({ household, key, provenance, resolution, saveValue }, context);
  } else {
    compareDisagreement(
      {
        complete,
        field,
        household,
        id,
        key,
        kind,
        localValue,
        playtime,
        provenance,
        resolution,
        saveValue,
      },
      comparison,
    );
  }
};

interface FactAgreement {
  readonly household: boolean;
  readonly key: string;
  readonly provenance: ProgressHistory["provenance"][string] | undefined;
  readonly resolution: ProgressHistory["resolutions"][string] | undefined;
  readonly saveValue: string | undefined;
}

const settleAgreement = (
  { household, key, provenance, resolution, saveValue }: FactAgreement,
  { comparison, lapsedHouseholdFacts }: ComparisonContext,
): void => {
  if (provenance && holdsGuess(provenance)) {
    comparison.promotions.push(key);
  }
  if (resolution) {
    comparison.settled.push(key);
    if (household && !resolutionHolds(resolution, saveValue ?? null)) {
      lapsedHouseholdFacts.add(key);
    }
  }
};

interface FactDisagreement extends FactAgreement {
  readonly complete: boolean;
  readonly field: SyncField;
  readonly id: string | undefined;
  readonly kind: FactKind;
  readonly localValue: string | undefined;
  readonly playtime: number | undefined;
}

const compareDisagreement = (fact: FactDisagreement, comparison: Mutable<Comparison>): void => {
  const { complete, field, id, household, key, localValue, saveValue, resolution } = fact;
  const direction =
    factRank(field, saveValue) > factRank(field, localValue) ? "forward" : "backward";
  // Only a complete field removes or lowers, and only quests the game reliably lists.
  if (direction === "backward" && (!complete || !questReplaceable(field, id))) {
    return;
  }
  if (!household && resolutionHolds(resolution, saveValue ?? null)) {
    return;
  }
  if (resolution) {
    comparison.settled.push(key);
  }
  comparison.differences.push(describeDifference(fact, direction));
};

const describeDifference = (
  { field, key, kind, localValue, playtime, provenance, saveValue }: FactDisagreement,
  direction: SyncDirection,
): SyncDifference => {
  const rule = POLICY_TABLE[provenance?.source ?? "none"][kind][direction];
  let policy = settleRule(rule, {
    direction,
    edited: provenance?.playtime,
    local: localValue,
    playtime,
  });
  // Guardrail: whatever the table says, a level is never lowered without asking.
  const decrease = kind === "level" && direction === "backward";
  if (decrease && policy !== "keep-local-and-tell") {
    policy = "ask-first";
  }
  let reason: AskReason | undefined;
  if (policy === "ask-first") {
    reason = decrease ? "level-decrease" : "local-disagrees";
  }
  return {
    applied: false,
    direction,
    field,
    key,
    kind,
    local: localValue,
    policy,
    provenance: provenance?.source,
    ...(reason ? { reason } : {}),
    save: saveValue,
  };
};

const guardAgainstManyRemovals = (comparison: Comparison): void => {
  const removals = comparison.differences.filter(
    ({ direction, policy }) =>
      direction === "backward" && (policy === "apply-silently" || policy === "apply-and-tell"),
  );
  // Guardrail: a bundle removing more than a handful of facts asks, in case a game ID was renamed.
  if (removals.length > REMOVAL_HANDFUL) {
    for (const removal of removals) {
      removal.policy = "ask-first";
      removal.reason = "many-removals";
    }
  }
};

const questReplaceable = (field: SyncField, id: string | undefined): boolean => {
  if (field !== "questStates") {
    return true;
  }
  const kind = id === undefined ? undefined : QUEST_KIND.get(id);
  return kind !== undefined && QUEST_KINDS_LISTED_AS_COMPLETED[kind];
};

export { compare, QUEST_KINDS_LISTED_AS_COMPLETED, REMOVAL_HANDFUL };
