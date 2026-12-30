import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import type { QuestId, StoreId, StoreUpgradeAction } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { LocalizedLabel, SegmentLookups, SourceSegment } from "./segments.js";
import { SPOILERED, fillMessage, formatConjunction } from "./segments.js";
import { describeStoreAvailability } from "./store-availability.js";

/** A store's `upgradeAction`; a store without one reads as upgrading. */
const STORE_ACTION_CLAUSES: Record<StoreUpgradeAction, LocalizedLabel> = {
  repair: () => /* @wc-include */ "after repairing",
};

/**
 * The conditions a store source needs before it sells the item, as one gated segment for the
 * `*_qualified` messages to place. Each clause is a bare phrase ("after repairing"), joined by the
 * locale's conjunction, so the message alone decides where the qualifier sits in the sentence.
 */
const buildStoreQualifier = (
  source: Readonly<{ storeId: StoreId; type: "scroll_bundle" | "store" }> & Source,
  lookups: SegmentLookups,
): SourceSegment | undefined =>
  inLocale(lookups.locale, () => formatStoreQualifier(source, lookups));

/** What the player does to the store itself, then what its stock needs. */
const storeClauses = (
  { availability, storeId }: Readonly<{ availability?: AvailabilityCondition; storeId: StoreId }>,
  sourceVisibility: VisibilityCondition,
  lookups: SegmentLookups,
): string[] => {
  const storeGate = lookups.storeVisibility[storeId];
  const hasStoreGate =
    storeGate !== undefined &&
    storeGate.type !== "always" &&
    (visibilityContains(sourceVisibility, { state: "available", storeId, type: "storeUnlock" }) ||
      visibilityContains(sourceVisibility, storeGate));
  const storeQuestIds = storeGate ? collectQuestIds(storeGate) : new Set<QuestId>();
  const stockClauses = availability
    ? describeStoreAvailability(availability, lookups, storeQuestIds)
    : [];
  return [
    ...(hasStoreGate ? [storeActionClause(lookups.stores[storeId]?.upgradeAction)] : []),
    ...(stockClauses ?? []).map(({ clause }) => clause),
  ];
};

const formatStoreQualifier = (
  source: Readonly<{ storeId: StoreId; type: "scroll_bundle" | "store" }> & Source,
  lookups: SegmentLookups,
): SourceSegment | undefined => {
  const { locale } = lookups;
  const sourceVisibility = source.visibility;
  if (!sourceVisibility || sourceVisibility.type === "always") {
    return undefined;
  }

  const clauses = storeClauses(source, sourceVisibility, lookups);
  if (clauses.length === 0) {
    return undefined;
  }

  return {
    condition: sourceVisibility,
    spoilered: fillMessage((slot) =>
      formatConjunction(
        clauses.map(() => slot(SPOILERED)),
        locale,
      ),
    ),
    unspoilered: [formatConjunction(clauses, locale)],
  };
};

const collectQuestIds = (condition: VisibilityCondition): Set<QuestId> => {
  if (condition.type === "questAvailable" || condition.type === "questCompleted") {
    return new Set([condition.questId]);
  }
  if (condition.type === "and" || condition.type === "or") {
    return new Set(condition.conditions.flatMap((child) => [...collectQuestIds(child)]));
  }
  return new Set();
};

const storeActionClause = (action: StoreUpgradeAction | undefined): string =>
  action ? STORE_ACTION_CLAUSES[action]() : /* @wc-include */ "after upgrading";

const visibilityContains = (
  condition: VisibilityCondition,
  expected: VisibilityCondition,
): boolean => {
  if (condition.type === "storeUnlock" && expected.type === "storeUnlock") {
    return condition.storeId === expected.storeId && condition.state === expected.state;
  }
  if (
    (condition.type === "questAvailable" || condition.type === "questCompleted") &&
    (expected.type === "questAvailable" || expected.type === "questCompleted")
  ) {
    return condition.questId === expected.questId;
  }
  if (condition.type === "and" || condition.type === "or") {
    return condition.conditions.some((child) => visibilityContains(child, expected));
  }
  return JSON.stringify(condition) === JSON.stringify(expected);
};

export { buildStoreQualifier, formatStoreQualifier };
