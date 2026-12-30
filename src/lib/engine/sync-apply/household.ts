import { PREGNANCY_QUEST_IDS } from "#lib/engine/craving-quest.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import { mutableCopy } from "#lib/utils/mutable.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { hasMember } from "#lib/utils/set.js";

import type { FieldSpec } from "../progress-fields.js";
import { PROGRESS_FIELD_SPECS } from "../progress-fields.js";
import { resolutionHolds } from "../provenance.js";
import { writeFact } from "../save-progress.js";
import type { ComparisonContext, SyncDifference, SyncField, SyncState } from "./contract.js";
import { ownEntry } from "./entries.js";

/**
 * These facts describe one household; a decision must keep or apply its dependent changes together.
 */
const isHouseholdFact = (field: SyncField, id: string | undefined): boolean => {
  const spec: FieldSpec = PROGRESS_FIELD_SPECS[field];
  return (
    spec.household === true ||
    (field === "questStates" && id !== undefined && hasMember(PREGNANCY_QUEST_IDS, id))
  );
};

const preserveHouseholdResolutions = ({
  comparison,
  history,
  lapsedHouseholdFacts,
}: ComparisonContext): void => {
  const household = comparison.differences.filter(({ field, key }) =>
    isHouseholdFact(field, key.split("/")[1]),
  );
  if (
    lapsedHouseholdFacts.size === 0 &&
    household.length > 0 &&
    household.every(({ key, save }) =>
      resolutionHolds(ownEntry(history.resolutions, key), save ?? null),
    )
  ) {
    comparison.differences = comparison.differences.filter(
      (difference) => !household.includes(difference),
    );
    comparison.settled = comparison.settled.filter(
      (key) => !household.some((difference) => difference.key === key),
    );
  }
};

/** Preserve the strictest dependent decision; never synthesize cascades over manual facts. */
const settleHousehold = (
  base: SyncState,
  differences: readonly Mutable<SyncDifference>[],
): void => {
  const household = differences.filter(({ field, key }) =>
    isHouseholdFact(field, key.split("/")[1]),
  );
  if (household.length === 0) {
    return;
  }
  const keep =
    householdIsInconsistent(base.progress, household) ||
    household.some(({ policy }) => policy === "keep-local-and-tell");
  const ask = household.some(({ policy }) => policy === "ask-first");
  if (!keep && !ask) {
    return;
  }
  setHouseholdPolicy(household, keep);
};

const householdIsInconsistent = (
  progress: ProgressState,
  household: readonly SyncDifference[],
): boolean => {
  const candidate = mutableCopy(progress);
  for (const difference of household) {
    writeFact(candidate, difference.key, difference.save);
  }
  const relationships = Object.values(candidate.villagerRelationships);
  const partners = relationships.filter((value) => value === "married" || value === "proposed");
  return (
    partners.length > 1 ||
    (!candidate.breakUpsDisabled && partners.length > 0 && relationships.includes("romantic"))
  );
};

const setHouseholdPolicy = (household: readonly Mutable<SyncDifference>[], keep: boolean): void => {
  const reason = household.some((difference) => difference.reason === "many-removals")
    ? "many-removals"
    : "local-disagrees";
  for (const difference of household) {
    difference.policy = keep ? "keep-local-and-tell" : "ask-first";
    if (keep) {
      delete difference.reason;
    } else {
      difference.reason = reason;
    }
  }
};

export { isHouseholdFact, preserveHouseholdResolutions, settleHousehold };
