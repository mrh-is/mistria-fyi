import { trackerData } from "#lib/data/index.js";
import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import type { SourceFilterId } from "#lib/data/source-filters.js";
import { isDoableToday, isSourceVisible } from "#lib/engine/availability.js";
import type { DayContext } from "#lib/engine/availability.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import type { Source } from "#lib/types/acquisition.js";
import type { VillagerId } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Mutable } from "#lib/utils/mutable.js";

/** The villager who gives a quest, or "none" for one no villager gives, such as an errand. */
type QuestGiver = "none" | VillagerId;

type SourceTypeGroup = "gifts" | "monsters" | "quests" | SourceFilterId;

/** The first eight groups follow the agreed order of use; other acquisition types follow. */
const SOURCE_TYPE_ORDER: readonly SourceTypeGroup[] = [
  "stores",
  "festivals",
  "gathering",
  "fishing",
  "mines",
  "quests",
  "gifts",
  "monsters",
  "crafting",
  "farming",
  "chests",
  "museum",
  "offerings",
  "perks",
  "dating",
  "progress",
];

interface SourceInstance {
  readonly group: SourceTypeGroup;
  readonly id: string;
  readonly questGiver?: QuestGiver;
  readonly source?: Source;
}

interface SourceGroupRow {
  readonly completed: boolean;
  readonly key: string;
  /** Can't be acted on yet, whatever "Show spoilers" reveals. */
  readonly locked?: boolean;
  readonly obtainable: boolean;
  /** The place for a quest itself when its data lists no acquisition source. */
  readonly questGiver?: QuestGiver;
  readonly sources: readonly Source[];
  readonly spoilered?: boolean;
  readonly visibility?: VisibilityCondition;
}

interface SourceSection<Row extends SourceGroupRow> extends SourceInstance {
  readonly completed: number;
  readonly rows: readonly {
    /** Whether the row adds to the section's totals: it's obtainable & the player can see it. */
    readonly counted: boolean;
    readonly doable: boolean;
    readonly entry: Row;
    readonly sources: readonly Source[];
  }[];
  readonly spoilered: boolean;
  readonly state: "done" | "later" | "now";
  readonly total: number;
}

/** The fields that say when or how a source works, not which one it is. */
const NON_IDENTITY_FIELDS = new Set([
  "availability",
  "visibility",
  "type",
  "cost",
  "unlockCondition",
  "trigger",
  "questType",
  "method",
]);

const identityText = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.join("-");
  }
  return typeof value === "string" ? value : JSON.stringify(value);
};

/** A source that no place, monster, quest, or villager names: every identifying field, but no gates. */
const otherInstance = (source: Source): SourceInstance => {
  const filter = SOURCE_FILTERS.find(({ types }) => types.includes(source.type));
  if (!filter) {
    throw new Error(`No source group for ${source.type}`);
  }
  const identity = Object.entries(source)
    .filter(([key]) => !NON_IDENTITY_FIELDS.has(key))
    .map(([, value]) => identityText(value));
  return { group: filter.id, id: [source.type, ...identity].join("-"), source };
};

/** The one place a source belongs to, or `undefined` when it isn't tied to a single place. */
const placeInstance = (source: Source): SourceInstance | undefined => {
  if ("storeId" in source && source.type !== "festival") {
    return { group: "stores", id: `store-${source.storeId}`, source };
  }
  // A letter names a festival only for its date, so it isn't something to do there.
  if ("festivalId" in source && source.type !== "reach_day") {
    return { group: "festivals", id: `festival-${source.festivalId}`, source };
  }
  if (source.type === "recipe") {
    const { stationId } = trackerData.recipes[source.recipeId];
    return { group: "crafting", id: `crafting-${stationId}`, source };
  }
  return "biomeId" in source && source.biomeId !== undefined
    ? { group: "mines", id: `mine-${source.biomeId}`, source }
    : undefined;
};

/** The monster, quest, or villager a source comes from. */
const giverInstance = (source: Source): SourceInstance | undefined => {
  if ("monsterId" in source) {
    return { group: "monsters", id: `monster-${source.monsterId}`, source };
  }
  if (source.type === "quest") {
    return { group: "quests", id: `quest-${source.questId}`, source };
  }
  return source.type === "spouseGift" || source.type === "proposal"
    ? { group: "gifts", id: `${source.type}-${source.villagerId}`, source }
    : undefined;
};

/**
 * Instances ignore stock facets, costs, & gates. A multi-location source is narrowed to one
 * location in each placement; facets of the same instance are reunited before checking availability.
 */
const sourceInstances = (source: Source): SourceInstance[] => {
  const place = placeInstance(source);
  if (place) {
    return [place];
  }
  if ("locationIds" in source && source.locationIds) {
    return source.locationIds.map((id) => ({
      group: "gathering",
      id: `${source.type}-${id}`,
      source: { ...source, locationIds: [id] },
    }));
  }
  if ("waterTypes" in source && source.waterTypes) {
    return source.waterTypes.map((id) => ({
      group: "fishing",
      id: `${source.type}-${id}`,
      source: { ...source, waterTypes: [id] },
    }));
  }
  return [giverInstance(source) ?? otherInstance(source)];
};

/** A row in one section, with only the sources that place it there. */
interface Placement<Row extends SourceGroupRow> {
  readonly entry: Row;
  readonly sources: Source[];
}

type PlacedInstance<Row extends SourceGroupRow> = {
  readonly placements: Mutable<Map<string, Placement<Row>>>;
} & SourceInstance;

/** Where a row with no sources goes: its quest's giver, or the page-wide progress section. */
const unsourcedInstance = ({ questGiver }: SourceGroupRow): SourceInstance => {
  if (questGiver === undefined) {
    return { group: "progress", id: "progress" };
  }
  return {
    group: "quests",
    id: questGiver === "none" ? "quest-errands" : `quest-giver-${questGiver}`,
    questGiver,
  };
};

/** Every source instance the rows have, with the rows it places. */
const placeRows = <Row extends SourceGroupRow>(entries: readonly Row[]): PlacedInstance<Row>[] => {
  const sections = new Map<string, PlacedInstance<Row>>();
  for (const entry of entries) {
    const instances: SourceInstance[] =
      entry.sources.length === 0
        ? [unsourcedInstance(entry)]
        : entry.sources.flatMap(sourceInstances);
    for (const instance of instances) {
      const section = sections.get(instance.id) ?? {
        ...instance,
        placements: new Map<string, Placement<Row>>(),
      };
      sections.set(instance.id, section);
      const placement = section.placements.get(entry.key) ?? { entry, sources: [] };
      section.placements.set(entry.key, placement);
      placement.sources.push(...(instance.source ? [instance.source] : []));
    }
  }
  return [...sections.values()];
};

const sectionState = <Row extends SourceGroupRow>(
  rows: SourceSection<Row>["rows"],
): SourceSection<Row>["state"] => {
  const counted = rows.filter((row) => row.counted);
  const remaining = counted.filter(({ entry }) => !entry.completed);
  // With nothing to count, hidden rows that are still to do keep the section open.
  const finished =
    counted.length > 0 || rows.every(({ entry }) => !entry.obtainable || entry.completed);
  if (remaining.length === 0 && finished) {
    return "done";
  }
  return remaining.some(({ doable }) => doable) ? "now" : "later";
};

/** Whether every row in the section comes only from sources the player hasn't reached. */
const isSectionSpoilered = (
  rows: readonly { readonly sources: readonly Source[] }[],
  spoilerState: UserProgressionState,
): boolean =>
  rows.length > 0 &&
  rows.every(
    ({ sources }) =>
      sources.length > 0 && sources.every((source) => !isSourceVisible(source, spoilerState)),
  );

const isCounted = (
  { entry, sources }: { readonly entry: SourceGroupRow; readonly sources: readonly Source[] },
  progression: UserProgressionState,
): boolean =>
  entry.obtainable &&
  entry.spoilered !== true &&
  isConditionVisible(entry.visibility, progression) &&
  (sources.length === 0 || sources.some((source) => isSourceVisible(source, progression)));

const toSection = <Row extends SourceGroupRow>(
  { placements, ...instance }: PlacedInstance<Row>,
  ctx: DayContext,
  spoilerState: UserProgressionState,
): SourceSection<Row> => {
  const rows = [...placements.values()].map(({ entry, sources }) => ({
    counted: isCounted({ entry, sources }, ctx.progressionState),
    doable: entry.locked !== true && isDoableToday({ sources, visibility: entry.visibility }, ctx),
    entry,
    sources,
  }));
  const counted = rows.filter((row) => row.counted);
  return {
    ...instance,
    completed: counted.filter(({ entry }) => entry.completed).length,
    rows,
    spoilered: isSectionSpoilered(rows, spoilerState),
    state: sectionState(rows),
    total: counted.length,
  };
};

interface SourceGroupFilters {
  readonly matchesSources?: (sources: readonly Source[]) => boolean;
  /** What decides a spoiler mask. Unlike availability, this can know about “Show spoilers”. */
  readonly spoilerState?: UserProgressionState;
}

/** Keep covered placements discoverable while tallying only their visible sources. */
const projectSourceGroups = <Row extends SourceGroupRow>(
  entries: readonly Row[],
  ctx: DayContext,
  { matchesSources = () => true, spoilerState = ctx.progressionState }: SourceGroupFilters = {},
): SourceSection<Row>[] =>
  placeRows(entries)
    .map((placed) => toSection(placed, ctx, spoilerState))
    .filter(({ rows }) => matchesSources(rows.flatMap(({ sources }) => sources)));

export { projectSourceGroups, SOURCE_TYPE_ORDER, sourceInstances };
export type { SourceGroupRow, SourceInstance, SourceSection, SourceTypeGroup };
