import { applyEngagementCascade } from "#lib/engine/household-merge.js";
import type { ProgressField } from "#lib/engine/progress-fields.js";
import type { FactProvenance, ProgressHistory } from "#lib/engine/provenance.js";
import { editPlaytime } from "#lib/engine/provenance.js";
import { getPartnerId, getSpouseId } from "#lib/engine/relationships.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

/** Types progress by field, so {@link rebaseFields} can walk it by key. */
const rebaseProgressFields = (
  target: Readonly<Record<ProgressField, unknown>>,
  before: Readonly<Record<ProgressField, unknown>>,
  after: Readonly<Record<ProgressField, unknown>>,
): void => {
  rebaseFields(target, before, after);
};

/** Rebase only edits made after confirmation; unchanged fields retain concurrent stored progress. */
const rebaseProgressEdits = (
  target: Mutable<ProgressState>,
  before: ProgressState,
  after: ProgressState,
): void => {
  rebaseProgressFields(target, before, after);
  const beforeSpouse = getSpouseId(before.villagerRelationships);
  const afterSpouse = getSpouseId(after.villagerRelationships);
  if (
    beforeSpouse !== afterSpouse ||
    getPartnerId(before.villagerRelationships) !== getPartnerId(after.villagerRelationships) ||
    (before.childChoice !== after.childChoice &&
      getSpouseId(target.villagerRelationships) !== afterSpouse)
  ) {
    // A later change of partners keeps that household together. A child choice must also stay
    // with the spouse it was made for.
    target.villagerRelationships = { ...after.villagerRelationships };
    target.breakUpsDisabled = after.breakUpsDisabled;
    target.childChoice = after.childChoice;
  } else {
    applyEngagementCascade(target.villagerRelationships, target.breakUpsDisabled);
  }
};

interface HistoryChange {
  readonly after: Readonly<ProgressHistory>;
  readonly before: Readonly<ProgressHistory>;
}

interface HistoryRebasePolicy {
  readonly appliedSave?: boolean;
  readonly keepTarget?: (key: string, entry: FactProvenance) => boolean;
}

/**
 * Rebases history as {@link rebaseProgressEdits} rebases progress: each entry `after` added,
 * changed, or removed since `before` applies to `target`, and every other entry keeps `target`'s.
 * Entries are whole, so a fact's source & playtime always come from the same recording. The last
 * save's baseline is whole too, and `appliedSave` says `after` applied a save.
 */
const rebaseHistory = (
  target: Mutable<ProgressHistory>,
  { before, after }: HistoryChange,
  { keepTarget, appliedSave = false }: HistoryRebasePolicy = {},
): void => {
  rebaseEntries(
    target.provenance,
    { after: after.provenance, before: before.provenance },
    keepTarget,
  );
  rebaseEntries(target.resolutions, { after: after.resolutions, before: before.resolutions });
  // The baseline's two fields describe one save, so they move together. A save `after` applied
  // replaces it even when the save left it as it was.
  if (
    appliedSave ||
    before.lastSavePlaytime !== after.lastSavePlaytime ||
    before.lastSaveUnordered !== after.lastSaveUnordered
  ) {
    if (after.lastSavePlaytime === undefined) {
      delete target.lastSavePlaytime;
    } else {
      target.lastSavePlaytime = after.lastSavePlaytime;
    }
    if (after.lastSaveUnordered === undefined) {
      delete target.lastSaveUnordered;
    } else {
      target.lastSaveUnordered = after.lastSaveUnordered;
    }
  }
};

const withPlaytime = (record: FactProvenance, playtime: number | undefined): FactProvenance => {
  const copy: Mutable<FactProvenance> = { ...record };
  if (playtime === undefined) {
    delete copy.playtime;
  } else {
    copy.playtime = playtime;
  }
  return copy;
};

interface ImportHistoryChange {
  readonly after: ProgressHistory;
  readonly before: ProgressHistory;
}

interface ImportEditTiming {
  readonly changed: readonly string[];
  readonly playtime: number | undefined;
}

/** Edits made after import confirmation carry the accepted save's playtime once it lands. */
const rebaseImportEdits = (
  target: Mutable<ProgressHistory>,
  { before, after }: ImportHistoryChange,
  { changed, playtime }: ImportEditTiming,
): void => {
  rebaseHistory(target, { after, before });
  const previous = editPlaytime(before);
  for (const key of changed) {
    const record = Object.hasOwn(after.provenance, key) ? after.provenance[key] : undefined;
    if (record?.source === "manual" || record?.source === "inferred") {
      target.provenance[key] =
        record.playtime === previous ? withPlaytime(record, playtime) : { ...record };
    }
  }
};

interface EntryChanges<Value> {
  readonly after: Readonly<Record<string, Value>>;
  readonly before: Readonly<Record<string, Value>>;
}

/** As {@link rebaseHistory}, entry by entry; `keepTarget` keeps `target`'s for a changed entry. */
const rebaseEntries = <Value>(
  target: Stateful<Record<string, Value>>,
  { before, after }: EntryChanges<Value>,
  keepTarget?: (key: string, entry: Value) => boolean,
): void => {
  const mergeKey = (key: string): void => {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) {
      return;
    }
    if (Object.hasOwn(after, key) && keepTarget?.(key, after[key]) === true) {
      return;
    }
    if (Object.hasOwn(after, key)) {
      target[key] = after[key];
    } else {
      Reflect.deleteProperty(target, key);
    }
  };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    mergeKey(key);
  }
};

const rebaseSet = (
  target: Mutable<Set<unknown>>,
  before: ReadonlySet<unknown>,
  after: ReadonlySet<unknown>,
): void => {
  for (const value of before) {
    if (!after.has(value)) {
      target.delete(value);
    }
  }
  for (const value of after) {
    if (!before.has(value)) {
      target.add(value);
    }
  }
};

const rebaseFields = (
  target: Mutable<Record<string, unknown>>,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): void => {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const previous = before[key];
    const current = after[key];
    const destination = target[key];
    if (previous instanceof Set && current instanceof Set && destination instanceof Set) {
      rebaseSet(destination, previous, current);
    } else if (isRecord(previous) && isRecord(current) && isRecord(destination)) {
      rebaseFields(destination, previous, current);
    } else if (previous !== current) {
      if (Object.hasOwn(after, key)) {
        target[key] = current;
      } else {
        Reflect.deleteProperty(target, key);
      }
    }
  }
};

export { rebaseHistory, rebaseImportEdits, rebaseProgressEdits };
