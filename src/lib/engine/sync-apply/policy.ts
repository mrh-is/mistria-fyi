import type { FactKind } from "../progress-fields.js";
import type { ProvenanceSource } from "../provenance.js";
import type { SyncDirection, SyncPolicy } from "./contract.js";

/**
 * `add-if-default` applies silently when the stored fact is at its default, so the save only adds,
 * and asks when it would replace a different value whose ordering is unknown.
 *
 * `by-playtime` is settled by ordering on `playtime`: a manual edit records the last applied save's playtime and
 * beats any save with that playtime or lower (`keep-local-and-tell`), while a newer save wins
 * (`apply-and-tell`). An edit without playtime lets the save advance it (`apply-and-tell`), but asks
 * before going backward. A stamped edit asks when the save has no readable playtime.
 */
type PolicyRule = "add-if-default" | "by-playtime" | SyncPolicy;

type PolicyRow = Readonly<Record<FactKind, Readonly<Record<SyncDirection, PolicyRule>>>>;

const SAVE_AUTHORITY: PolicyRow = {
  level: { backward: "ask-first", forward: "apply-silently" },
  quest: { backward: "apply-and-tell", forward: "apply-silently" },
  tick: { backward: "apply-and-tell", forward: "apply-silently" },
};

/**
 * The policy for each difference, by the stored fact's provenance (`none` for a fact with no
 * history) & kind, before the guardrails. A save or inference is superseded by the save. A manual
 * edit is ordered by playtime; without a playtime, it lets the save advance it but asks before going
 * backward. A fact from before provenance existed (`unknown`) lets the save add a fact still at its
 * default, but replacing or removing a value asks.
 */
const POLICY_TABLE: Readonly<Record<"none" | ProvenanceSource, PolicyRow>> = {
  inferred: SAVE_AUTHORITY,
  manual: {
    level: { backward: "by-playtime", forward: "by-playtime" },
    quest: { backward: "by-playtime", forward: "by-playtime" },
    tick: { backward: "by-playtime", forward: "by-playtime" },
  },
  none: SAVE_AUTHORITY,
  save: SAVE_AUTHORITY,
  unknown: {
    level: { backward: "ask-first", forward: "add-if-default" },
    quest: { backward: "ask-first", forward: "add-if-default" },
    tick: { backward: "ask-first", forward: "add-if-default" },
  },
};

interface PolicyFacts {
  readonly direction: SyncDirection;
  readonly edited: number | undefined;
  readonly local: string | undefined;
  readonly playtime: number | undefined;
}

const settleRule = (
  rule: PolicyRule,
  { direction, edited, local, playtime }: PolicyFacts,
): SyncPolicy => {
  if (rule === "add-if-default") {
    return local === undefined ? "apply-silently" : "ask-first";
  }
  if (rule !== "by-playtime") {
    return rule;
  }
  if (edited === undefined) {
    return direction === "forward" ? "apply-and-tell" : "ask-first";
  }
  return byPlaytime(edited, playtime);
};

const byPlaytime = (edited: number | undefined, playtime: number | undefined): SyncPolicy => {
  if (edited === undefined || playtime === undefined) {
    return "ask-first";
  }
  return playtime > edited ? "apply-and-tell" : "keep-local-and-tell";
};

export { POLICY_TABLE, settleRule };
