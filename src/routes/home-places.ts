import { projectSourceChecklist } from "#lib/controllers/source-checklist.js";
import { trackerData } from "#lib/data/index.js";
import { getDisplayBadges } from "#lib/engine/availability.js";
import { DAYS_PER_WEEK } from "#lib/engine/game-calendar.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectQuests } from "#lib/engine/projections/quests.js";
import { ledgerShelf, sourceLedgerPlacement } from "#lib/presentation/ledger.js";
import { projectSourceGroups } from "#lib/presentation/source-groups.js";
import type { SourceGroupRow, SourceSection } from "#lib/presentation/source-groups.js";
import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";

// Roughly 20% above Spring 1 in the day-one fixture. The fixture tests also bound later saves.
const HOME_PLACES_WARNING_LIMIT = 1010;

/** Saturday's index in a week that starts on Monday. */
const SATURDAY = 6;
/** Where each kind of place sorts on Home: what's only on today first, then what's always there. */
const RANK = { crafting: 4, gathering: 2, quests: 1, stores: 3, today: 0 };

const QUEST_STARTS = new Map(
  Object.values(trackerData.quests).flatMap((quests) => Object.entries(quests)),
);

// These shops are the visiting vendors at the Saturday Market. The ledger already checks each
// store's unlock; Home also knows whether the weekly market is on. See #724 for replacing both
// the vendor list and the weekly day check below with generated schedule data.
const MARKET_STALLS = new Set(["darcy", "louis", "merri", "vera", "wheedle", "zorel"]);
const FREE_GATHERING = new Set([
  "forage",
  "fish",
  "dive",
  "bug_catch",
  "artifact_dig",
  "mines_dig_site",
  "mine_fish",
  "mine",
]);

const dependsOnSeason = (condition: AvailabilityCondition | undefined): boolean => {
  if (!condition) {
    return false;
  }
  if (condition.type === "all" || condition.type === "any") {
    return condition.conditions.some(dependsOnSeason);
  }
  if (condition.type === "not") {
    return dependsOnSeason(condition.condition);
  }
  if (condition.type === "gamePredicate") {
    return condition.predicate === "is_day_type" || condition.predicate === "reached_date";
  }
  return condition.type === "season" || condition.type === "weather";
};

const whenKnown = (source: Source): boolean =>
  !("availability" in source && dependsOnSeason(source.availability));

/** Whether everything a store sells belongs to the same single season. */
const sellsOneSeason = (section: SourceSection<SourceGroupRow>): boolean => {
  const seasons = section.rows.flatMap(({ sources }) =>
    sources.map((stock) => getDisplayBadges([stock]).seasons),
  );
  return (
    seasons.length > 0 &&
    seasons.every((entry) => entry?.length === 1 && entry[0] === seasons[0]?.[0])
  );
};

const storeRank = (
  storeId: string,
  section: SourceSection<SourceGroupRow>,
  day: number | undefined,
): number | undefined => {
  if (MARKET_STALLS.has(storeId)) {
    return day !== undefined && day % DAYS_PER_WEEK === SATURDAY ? RANK.today : undefined;
  }
  if (sellsOneSeason(section)) {
    return day === undefined ? undefined : RANK.today;
  }
  return RANK.stores;
};

const sourceRank = ({ type }: Source): number | undefined => {
  if (FREE_GATHERING.has(type)) {
    return RANK.gathering;
  }
  return type === "station" ? RANK.crafting : undefined;
};

const placeRank = (
  section: SourceSection<SourceGroupRow>,
  ctx: ProgressContext,
): number | undefined => {
  const { group, source } = section;
  if (!source) {
    return undefined;
  }
  const { day } = ctx.worldState;
  if (group === "festivals") {
    return day === undefined ? undefined : RANK.today;
  }
  if (group === "stores" && "storeId" in source && source.storeId !== undefined) {
    return storeRank(source.storeId, section, day);
  }
  return sourceRank(source);
};

interface HomePlaces {
  places: { count: number; id: string; rank: number; source?: Source }[];
  total: number;
}

/** Home rolls newly available quests into one shortcut to the Quests category. */
const availableQuests = (ctx: ProgressContext) =>
  projectQuests(ctx).rows.filter(
    ({ completed, doable, id }) =>
      !completed &&
      doable &&
      ctx.progress.questStates[id] !== "obtained" &&
      (ctx.worldState.day !== undefined || !dependsOnSeason(QUEST_STARTS.get(id)?.startCondition)),
  );

const projectHomePlaces = (ctx: ProgressContext): HomePlaces => {
  const open = new Set<string>();
  const showsSource = ctx.worldState.day === undefined ? whenKnown : () => true;
  const places = projectSourceGroups(projectSourceChecklist(ctx), ctx).flatMap((section) => {
    const rank = placeRank(section, ctx);
    if (section.spoilered || rank === undefined || !section.source) {
      return [];
    }
    const todo = section.rows.filter(
      (row) => ledgerShelf(sourceLedgerPlacement(row, ctx), showsSource) === "todo",
    );
    for (const { entry } of todo) {
      open.add(entry.key);
    }
    return todo.length > 0
      ? [{ count: todo.length, id: section.id, rank, source: section.source }]
      : [];
  });

  const quests = availableQuests(ctx);
  for (const { id } of quests) {
    open.add(`quests:quest:${id}`);
  }
  const questPlace =
    quests.length === 0
      ? []
      : [{ count: quests.length, id: "quests", rank: RANK.quests, source: undefined }];

  return {
    places: [...places, ...questPlace].toSorted(
      (left, right) =>
        left.rank - right.rank || right.count - left.count || left.id.localeCompare(right.id),
    ),
    total: open.size,
  };
};

export { HOME_PLACES_WARNING_LIMIT, projectHomePlaces };
export type { HomePlaces };
