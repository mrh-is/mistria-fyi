import { questStateRank } from "#lib/engine/domain-primitives.js";
import type { ProgressHistory } from "#lib/engine/provenance.js";
import { holdsGuess, progressFacts } from "#lib/engine/provenance.js";
import { mergeProgress } from "#lib/engine/save-progress.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

import type {
  AdoptedProgress,
  LoadedProgress,
  RetainedProgress,
} from "../progress-storage/loaded-progress.js";
import { rebaseHistory } from "./rebase.js";

interface CapturedImportHistory {
  readonly baseHistory: ProgressHistory;
  readonly importedSave: boolean;
}

/** Reconciles the captured preview, including unsaved edits, with what another tab stored. */
const mergeCapturedImport = (
  stored: Stateful<AdoptedProgress>,
  captured: LoadedProgress,
  { baseHistory, importedSave }: CapturedImportHistory,
): AdoptedProgress => {
  const storedFacts = progressFacts(stored.progress);
  mergeProgress(stored.progress, captured.progress);
  mergeRetainedProgress(stored.retained, captured.retained);
  if (importedSave) {
    stored.lastImport = captured.lastImport;
  }
  const mergedFacts = progressFacts(stored.progress);
  const capturedFacts = progressFacts(captured.progress);
  const storedProvenance = stored.history.provenance;
  // A save agreeing with a fact already stored leaves its provenance alone, unless the save
  // confirms a guess for the value the merge kept.
  rebaseHistory(
    stored.history,
    { after: captured.history, before: baseHistory },
    {
      appliedSave: importedSave,
      keepTarget: (key, { source }) =>
        (source === "save" || source === "unknown") &&
        !(
          source === "save" &&
          Object.hasOwn(storedProvenance, key) &&
          holdsGuess(storedProvenance[key]) &&
          capturedFacts.get(key) === mergedFacts.get(key)
        ) &&
        storedFacts.has(key) &&
        storedFacts.get(key) === mergedFacts.get(key),
    },
  );
  return stored;
};

const raiseLevels = (
  target: Mutable<Record<string, number>>,
  imported: Readonly<Record<string, number>>,
): void => {
  for (const [id, level] of recordEntries(imported)) {
    target[id] = Math.max(target[id] ?? 0, level);
  }
};

/** Retain unknown IDs from both sides of an additive import; opaque relationship conflicts keep storage. */
const mergeRetainedProgress = (
  target: Mutable<RetainedProgress>,
  imported: RetainedProgress,
): void => {
  for (const field of ["animalCosmetics", "animals", "lists"] as const) {
    const entries: Record<string, string[] | undefined> = target[field];
    for (const [id, values] of recordEntries(imported[field])) {
      entries[id] = [...new Set([...(entries[id] ?? []), ...values])];
    }
  }
  raiseLevels(target.heartLevels, imported.heartLevels);
  raiseLevels(target.skillLevels, imported.skillLevels);
  for (const [id, value] of recordEntries(imported.questStates)) {
    if (questStateRank(value) > questStateRank(target.questStates[id] ?? "none")) {
      target.questStates[id] = value;
    }
  }
  target.villagerRelationships = {
    ...imported.villagerRelationships,
    ...target.villagerRelationships,
  };
};

export { mergeCapturedImport };
