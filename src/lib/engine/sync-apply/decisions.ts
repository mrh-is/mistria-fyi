import type { Mutable } from "#lib/utils/mutable.js";

import type { SaveExtraction } from "../import-save/extraction.js";
import { confirmedBySave } from "../provenance.js";
import type { ProgressHistory } from "../provenance.js";
import { appliedFact, recordSavePlaytime, writeFact } from "../save-progress.js";
import { compare } from "./compare.js";
import type {
  Comparison,
  FactsQuestion,
  SyncAnswers,
  SyncDifference,
  SyncOutcome,
  SyncResult,
  SyncState,
} from "./contract.js";
import { ownEntry, withoutKey } from "./entries.js";
import { isHouseholdFact } from "./household.js";

interface ApplyToFarmOptions {
  readonly answers: SyncAnswers;
  readonly farmSwitch: SyncResult["farmSwitch"];
  readonly unknownIds: SyncResult["unknownIds"];
}

const applyFactDecisions = (
  base: Mutable<SyncState>,
  extraction: SaveExtraction,
  {
    answers,
    farmSwitch,
    playtime,
    rolledBack,
    unknownIds,
  }: ApplyToFarmOptions & Omit<ApplyComparisonOptions, "accepted">,
): SyncOutcome => {
  const { differences, promotions, settled } = compare(base, extraction);
  const questions = factQuestions(differences);
  const unanswered = questions.filter(({ id }) => {
    const answer = answers[id];
    return answer !== "accept" && answer !== "keep";
  });
  if (unanswered.length > 0) {
    return { kind: "ask", questions: unanswered };
  }

  const accepted = new Set(
    questions.flatMap((question) =>
      answers[question.id] === "accept" ? question.differences.map(({ key }) => key) : [],
    ),
  );
  applyComparison(base, { differences, promotions, settled }, { accepted, playtime, rolledBack });
  return {
    kind: "applied",
    result: {
      differences,
      ...(farmSwitch ? { farmSwitch } : {}),
      ...(rolledBack ? { rollback: "accepted" } : {}),
      state: base,
      unknownIds,
    },
  };
};

interface ApplyComparisonOptions {
  readonly accepted: ReadonlySet<string>;
  readonly playtime: number | undefined;
  readonly rolledBack: boolean;
}

const applyComparison = (
  base: Mutable<SyncState>,
  { differences, promotions, settled }: Comparison,
  { accepted, playtime, rolledBack }: ApplyComparisonOptions,
): void => {
  const { history } = base;
  for (const key of settled) {
    history.resolutions = withoutKey(history.resolutions, key);
  }
  for (const key of promotions) {
    history.provenance[key] = confirmedBySave(history.provenance[key], playtime);
  }
  for (const difference of differences) {
    applyDifference(base, difference, { accepted, playtime });
  }
  recordSavePlaytime(history, playtime);
  if (rolledBack && playtime !== undefined) {
    capManualPlaytime(history, playtime);
  }
};

const applyDifference = (
  { history, progress }: Mutable<SyncState>,
  difference: Mutable<SyncDifference>,
  { accepted, playtime }: Pick<ApplyComparisonOptions, "accepted" | "playtime">,
): void => {
  const { key, policy, save } = difference;
  difference.applied =
    policy === "apply-silently" ||
    policy === "apply-and-tell" ||
    (policy === "ask-first" && accepted.has(key));
  if (difference.applied) {
    writeFact(progress, key, save);
    history.provenance[key] = appliedFact(ownEntry(history.provenance, key), "save", {
      after: save,
      before: difference.local,
      playtime,
    });
    history.resolutions = withoutKey(history.resolutions, key);
  } else if (policy === "ask-first") {
    history.resolutions[key] = { saveValue: save ?? null };
  }
};

// Edits stamped after the save rolled back to keep beating it (they survived it), but the next
// save that disagrees with them wins.
const capManualPlaytime = (history: Mutable<ProgressHistory>, playtime: number): void => {
  for (const record of Object.values(history.provenance)) {
    if (record.source === "manual" && record.playtime !== undefined) {
      record.playtime = Math.min(record.playtime, playtime);
    }
  }
};

/** One question per field & reason; the dependent household has its own field identity. */
const factQuestions = (differences: readonly SyncDifference[]): FactsQuestion[] => {
  const groups = new Map<string, SyncDifference[]>();
  const addToGroup = (difference: SyncDifference): void => {
    if (difference.policy !== "ask-first" || !difference.reason) {
      return;
    }
    const household = isHouseholdFact(difference.field, difference.key.split("/")[1]);
    const group = `${household ? "household" : difference.field}:${difference.reason}`;
    groups.set(group, [...(groups.get(group) ?? []), difference]);
  };
  for (const difference of differences) {
    addToGroup(difference);
  }
  return [...groups].map(([group, grouped]) => ({
    differences: grouped,
    field: isHouseholdFact(grouped[0].field, grouped[0].key.split("/")[1])
      ? "household"
      : grouped[0].field,
    id: `facts:${group}:${grouped
      .map(({ key, local, save }) => `${key}=${local ?? ""}>${save ?? ""}`)
      .toSorted()
      .join(",")}`,
    kind: "facts",
    reason: grouped[0].reason ?? "local-disagrees",
  }));
};

export { applyFactDecisions };
export type { ApplyToFarmOptions };
