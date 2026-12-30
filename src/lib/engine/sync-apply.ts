/**
 * Applying a synced save: given stored progress & an extracted save, how each difference between
 * them is settled, and the state that results. Pure: the receiver (`#lib/sync/receiver.js`) asks the
 * questions, & the store computes & writes the result in one write. See `docs/sync.md` § Applying a
 * bundle.
 *
 * Each difference gets one `SyncPolicy` from `POLICY_TABLE` (`sync-apply/policy.ts`), keyed by the
 * stored fact's provenance & the kind of fact, then the guardrails (`sync-apply/compare.ts`): a level
 * decrease, or more than a handful of removals in one bundle, asks first whatever the table says.
 * Questions are answered by calling {@link applySyncBundle} again with the answers; anything a
 * question would change is written only once every question is answered.
 */

import type { FarmIdentity } from "#lib/types/save-identity.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

import type { SaveExtraction } from "./import-save/extraction.js";
import { progressFacts } from "./provenance.js";
import { compareFarms, mergeFarmIdentity } from "./save-identity.js";
import type {
  SyncAnswers,
  SyncBundle,
  SyncOptions,
  SyncOutcome,
  SyncQuestion,
  SyncResult,
  SyncState,
} from "./sync-apply/contract.js";
import type { ApplyToFarmOptions } from "./sync-apply/decisions.js";
import { applyFactDecisions } from "./sync-apply/decisions.js";
import { cloneState } from "./sync-apply/entries.js";

// ─── The receipt ────────────────────────────────────────────────────

/**
 * What this device last applied: the save's hash &, when it came through a code, the mailbox &
 * counter of its envelope. A computer's own applies have only the hash.
 */
interface SyncReceipt {
  readonly counter?: number;
  readonly hash: string;
  readonly mailboxId?: string;
}

/**
 * Whether the receipt already covers a save, so it's skipped. An envelope is covered only when its
 * mailbox matches & its counter isn't higher, so a new code's envelopes always apply; the computer's
 * own applies, which have no envelope, are covered by the save's hash.
 */
const receiptCovers = (
  receipt: Readonly<SyncReceipt> | undefined,
  incoming: Readonly<SyncReceipt>,
): boolean => {
  if (receipt === undefined) {
    return false;
  }
  if (incoming.mailboxId === undefined || incoming.counter === undefined) {
    return receipt.hash === incoming.hash;
  }
  return (
    receipt.mailboxId === incoming.mailboxId &&
    receipt.counter !== undefined &&
    incoming.counter <= receipt.counter
  );
};

// ─── Applying ───────────────────────────────────────────────────────

/**
 * Settles every difference between `state` & the save, or returns the questions still unanswered.
 * Questions come in stages, since each answer changes what follows: whether this is the tracked
 * farm, then whether to roll back to an older save, then every field's questions at once.
 * `state` & `options.fresh` are never modified.
 */
const applySyncBundle = (
  state: SyncState,
  bundle: SyncBundle,
  { answers = {}, fresh }: SyncOptions,
): SyncOutcome => {
  const unknownIds = unknownSaveIds(bundle.extraction);
  const local = cloneState(state);
  const farm = resolveFarm(state, bundle.farm, { answers, fresh });
  if ("question" in farm) {
    return { kind: "ask", questions: [farm.question] };
  }
  const base = farm.farmSwitch ? cloneState(fresh) : local;
  base.farm = mergeFarmIdentity(farm.farmSwitch ? null : state.farm, bundle.farm);
  return applyToFarm(base, bundle, { answers, farmSwitch: farm.farmSwitch, unknownIds });
};

const resolveFarm = (
  state: SyncState,
  incoming: FarmIdentity,
  { answers, fresh }: Required<SyncOptions>,
): { farmSwitch: SyncResult["farmSwitch"] } | { question: SyncQuestion } => {
  const match = compareFarms(state.farm, incoming);
  if (match === "unidentified" && tracksProgress(state, fresh)) {
    return resolveUnidentifiedFarm(state, incoming, answers);
  }
  return { farmSwitch: match === "different" ? { backup: cloneState(state) } : undefined };
};

const resolveUnidentifiedFarm = (
  state: SyncState,
  incoming: FarmIdentity,
  answers: SyncAnswers,
): ReturnType<typeof resolveFarm> => {
  const question = { id: `farm:${farmLabel(incoming)}`, kind: "farm" } as const;
  const answer = answers[question.id];
  if (answer !== "same-farm" && answer !== "new-farm") {
    return { question };
  }
  return { farmSwitch: answer === "new-farm" ? { backup: cloneState(state) } : undefined };
};

const olderSaveQuestion = (
  playtime: number | undefined,
  lastPlaytime: number | undefined,
  farm: FarmIdentity,
) => {
  if (playtime === undefined || lastPlaytime === undefined || !(playtime < lastPlaytime)) {
    return;
  }
  return {
    id: `older-save:${farmLabel(farm)}:${playtime}:${lastPlaytime}`,
    kind: "older-save",
    lastPlaytime,
    playtime,
  } as const;
};

const applyToFarm = (
  base: Mutable<SyncState>,
  bundle: SyncBundle,
  options: ApplyToFarmOptions,
): SyncOutcome => {
  const playtime = bundle.extraction.identity.playtime.value;
  const question = olderSaveQuestion(playtime, base.history.lastSavePlaytime, bundle.farm);
  if (question) {
    const answer = options.answers[question.id];
    if (answer === "keep") {
      return {
        kind: "applied",
        result: {
          differences: [],
          rollback: "declined",
          state: base,
          unknownIds: options.unknownIds,
        },
      };
    }
    if (answer !== "accept") {
      return { kind: "ask", questions: [question] };
    }
  }
  return applyFactDecisions(base, bundle.extraction, {
    ...options,
    playtime,
    rolledBack: question !== undefined,
  });
};

// ─── Helpers ────────────────────────────────────────────────────────

/** Whether `state` holds anything beyond a new farm's starting progress. */
const tracksProgress = (state: SyncState, fresh: SyncState): boolean => {
  const [tracked, start] = [progressFacts(state.progress), progressFacts(fresh.progress)];
  return (
    tracked.size !== start.size || [...tracked].some(([key, value]) => start.get(key) !== value)
  );
};

const farmLabel = ({ saveNumber }: FarmIdentity): string => saveNumber ?? "unknown";

const unknownSaveIds = (extraction: SaveExtraction): SyncResult["unknownIds"] => {
  const unknownIds: Mutable<SyncResult["unknownIds"]> = {};
  for (const [field, extracted] of recordEntries(extraction.fields)) {
    const ids = extracted.diagnostics.flatMap((diagnostic) =>
      diagnostic.code === "unknown-id" ? [diagnostic.id] : [],
    );
    if (ids.length > 0) {
      unknownIds[field] = [...new Set(ids)];
    }
  }
  return unknownIds;
};

export { applySyncBundle, receiptCovers };
export type { SyncReceipt };
