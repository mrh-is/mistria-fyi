import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { QuestId } from "#lib/types/tracker-data.js";
import { requireEntry } from "#lib/utils/format.js";

import { plainPerkLabel } from "./labels.js";
import type { SegmentLookups } from "./segments.js";
import { formatAlternatives } from "./segments.js";

/** A condition clause in both of the forms a store qualifier renders it in. */
interface StoreClause {
  /** Form inside an "after one of" list: "reaching Mines floor 20". */
  readonly branch: string;
  /** Standalone form, appended after the store name: "after reaching Mines floor 20". */
  readonly clause: string;
}

/** One "after one of" option: its first clause in branch form, any further ones appended. */
const branchLabel = (clauses: readonly StoreClause[]): string =>
  clauses
    .map(({ branch, clause }, index) => (index === 0 ? branch : /* @wc-include */ `, ${clause}`))
    .join("");

const same = (text: string): StoreClause => ({ branch: text, clause: text });

/** Each condition type's conditions, for the describers that read their fields. */
type ConditionByType = { readonly [Type in AvailabilityCondition as Type["type"]]: Type };

type AvailabilityDescriber<Type extends keyof ConditionByType> = (
  condition: ConditionByType[Type],
  lookups: SegmentLookups,
  storeQuestIds: ReadonlySet<QuestId>,
) => StoreClause[] | undefined;

/** The store page already shows when a store sells the item, so these need no clause. */
const needsNoClause = (): StoreClause[] => [];

/** A condition with no phrase. `all` skips it; `any` leaves out its whole list. */
const hasNoClause = (): undefined => undefined;

const describeQuest: AvailabilityDescriber<"quest"> = (
  { questId, state },
  lookups,
  storeQuestIds,
) => {
  if (storeQuestIds.has(questId)) {
    return [];
  }
  if (questId.startsWith("repair_")) {
    return [same(/* @wc-include */ "after repairing")];
  }
  if (questId.startsWith("upgrade_")) {
    return [same(/* @wc-include */ "after upgrading")];
  }
  const quest = requireEntry(lookups.questNames, questId, "questNames");
  return state === "completed"
    ? [
        {
          branch: /* @wc-include */ `completing ${quest}`,
          clause: /* @wc-include */ `after completing ${quest}`,
        },
      ]
    : [
        {
          branch: `${quest} is available`,
          clause: /* @wc-include */ `once ${quest} is available`,
        },
      ];
};

const AVAILABILITY_DESCRIBERS: {
  [Type in keyof ConditionByType]: AvailabilityDescriber<Type>;
} = {
  all: ({ conditions }, lookups, storeQuestIds) =>
    conditions.flatMap((child) => describeStoreAvailability(child, lookups, storeQuestIds) ?? []),
  always: needsNoClause,
  any: ({ conditions }, lookups, storeQuestIds) => {
    const branches = conditions.map(
      (child) => describeStoreAvailability(child, lookups, storeQuestIds) ?? [],
    );
    if (branches.some((branch) => branch.length === 0)) {
      return;
    }
    const options = formatAlternatives(
      branches.map((branch) => branchLabel(branch)),
      lookups.locale,
    );
    return [same(/* @wc-include */ `after one of: ${options}`)];
  },
  dateUnlocked: hasNoClause,
  gamePredicate: hasNoClause,
  hasUpperFloor: () => [same(/* @wc-include */ "after upgrading your home")],
  heartLevel: (condition, lookups) => {
    const villager = requireEntry(lookups.villagerNames, condition.villagerId, "villagerNames");
    const level = String(condition.level);
    return [
      {
        branch: `${level} hearts with ${villager}`,
        clause: /* @wc-include */ `at ${level} hearts with ${villager}`,
      },
    ];
  },
  isDating: () => [same(/* @wc-include */ "while dating someone")],
  itemAcquired: hasNoClause,
  mineFloor: (condition) => {
    const floor = String(condition.floor);
    return [
      {
        branch: /* @wc-include */ `reaching Mines floor ${floor}`,
        clause: /* @wc-include */ `after reaching Mines floor ${floor}`,
      },
    ];
  },
  not: hasNoClause,
  perkUnlocked: ({ perkId }, lookups) => {
    const perk = plainPerkLabel(perkId, lookups);
    return [{ branch: perk, clause: /* @wc-include */ `with ${perk}` }];
  },
  quest: describeQuest,
  reachedSeason: (condition, lookups) => {
    const season = lookups.seasonNames[condition.season];
    return [
      {
        branch: /* @wc-include */ `reaching ${season}`,
        clause: /* @wc-include */ `after reaching ${season}`,
      },
    ];
  },
  renownLevel: hasNoClause,
  season: needsNoClause,
  skillLevel: (condition, lookups) => {
    const skill = requireEntry(lookups.skillNames, condition.skillId, "skillNames");
    const level = String(condition.level);
    return [
      {
        branch: `${skill} level ${level}`,
        clause: /* @wc-include */ `at ${skill} level ${level}`,
      },
    ];
  },
  time: needsNoClause,
  weather: needsNoClause,
};

const describeCondition = <Type extends keyof ConditionByType>(
  type: Type,
  ...args: Readonly<Parameters<AvailabilityDescriber<Type>>>
): StoreClause[] | undefined => AVAILABILITY_DESCRIBERS[type](...args);

/** The clauses a condition needs, or `undefined` when it has no phrase. */
const describeStoreAvailability = (
  condition: AvailabilityCondition,
  lookups: SegmentLookups,
  storeQuestIds: ReadonlySet<QuestId>,
): StoreClause[] | undefined =>
  describeCondition(condition.type, condition, lookups, storeQuestIds);

export { describeStoreAvailability };
