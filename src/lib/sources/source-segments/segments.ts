import type { LocaleCode } from "#lib/types/locale.js";
import type {
  CraftingStationId,
  QuestId,
  QuestType,
  Season,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { BaseSegmentLookups, NameLookup } from "#lib/utils/format.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

type SegmentLookups = {
  readonly animalNames: NameLookup<TrackerData["animals"]>;
  readonly dateNames: NameLookup<TrackerData["dates"]>;
  readonly entityVisibility?: VisibilityCondition;
  readonly itemVisibility: VisibilityLookup<TrackerData["items"]>;
  /** The locale every message & name in these lookups renders in. */
  readonly locale: LocaleCode;
  readonly locationNames: Readonly<Partial<Record<string, string>>>;
  readonly monsterNames: Readonly<Partial<Record<string, string>>>;
  readonly mountNames: NameLookup<TrackerData["mount"]["appearances"]>;
  readonly museumWingNames: Readonly<Partial<Record<string, string>>>;
  readonly questTypes: Readonly<Partial<Record<QuestId, QuestType>>>;
  readonly questVillagerIds: Readonly<Partial<Record<QuestId, VillagerId>>>;
  readonly recipeStations: Readonly<
    Partial<Record<keyof TrackerData["recipes"], CraftingStationId>>
  >;
  /** The game's season names in the active locale (`ui` chunk). */
  readonly seasonNames: Readonly<Record<Season, string>>;
  readonly stationNames: Readonly<Partial<Record<string, string>>>;
  readonly storeVisibility: VisibilityLookup<TrackerData["stores"]>;
  readonly villagerNames: NameLookup<TrackerData["villagers"]>;
  readonly villagerVisibility: VisibilityLookup<TrackerData["villagers"]>;
  readonly waterNames: Readonly<Partial<Record<string, string>>>;
} & BaseSegmentLookups &
  Pick<TrackerData, "categoryVisibility">;

type SourceSegment =
  | {
      readonly condition: VisibilityCondition;
      readonly spoilered?: readonly [SourceSegment, ...SourceSegment[]];
      readonly unspoilered: readonly [SourceSegment, ...SourceSegment[]];
    }
  | { readonly spoilered: true }
  | string;

type Segments = readonly [SourceSegment, ...SourceSegment[]];

type Slot = readonly SourceSegment[] | SourceSegment;

type VisibilityLookup<Names> = Readonly<Partial<Record<keyof Names, VisibilityCondition>>>;

const SPOILERED: SourceSegment = { spoilered: true };

type LocalizedLabel = () => string;

const SLOT_MARKER = /(?<slot>\d+)/u;

/**
 * Renders a localized message whose placeholders hold segments rather than plain text. `render`
 * receives a `slot` function that swaps a segment for a private-use marker; the rendered string is
 * split back apart at the markers, so each locale's word order decides where the segments land.
 */
const fillMessage = (render: (slot: (value: Slot) => string) => string): Segments => {
  const slots: Slot[] = [];
  const text = render((value) => {
    slots.push(value);
    return `${String(slots.length - 1)}`;
  });

  const used = new Set<number>();
  const parts = text.split(SLOT_MARKER).map((part, index) => {
    if (index % 2 === 0) {
      return part;
    }
    const slotIndex = Number(part);
    used.add(slotIndex);
    return slots[slotIndex] ?? [];
  });
  if (used.size !== slots.length) {
    throw new Error(`Message dropped a placeholder: ${JSON.stringify(text)}`);
  }

  return joinSegments(...parts.filter((part) => part !== ""));
};

/** Joins alternatives the way the locale writes "A, B, or C". */
const formatAlternatives = (items: readonly string[], locale: LocaleCode): string =>
  new Intl.ListFormat(locale, { type: "disjunction" }).format(items);

/** Joins required conditions the way the locale writes "A, B, and C". */
const formatConjunction = (items: readonly string[], locale: LocaleCode): string =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(items);

const joinSegments = (
  ...parts: readonly (readonly SourceSegment[] | SourceSegment)[]
): Segments => {
  const merged: SourceSegment[] = [];
  for (const segment of parts.flat()) {
    const last = merged.at(-1);
    if (typeof segment === "string" && typeof last === "string") {
      merged[merged.length - 1] = last + segment;
    } else {
      merged.push(segment);
    }
  }

  if (!isNonEmptyArray(merged)) {
    throw new Error("joinSegments: no segments provided");
  }
  return merged;
};

const gatedSourceLabel = (label: string, condition?: VisibilityCondition): Segments =>
  condition && condition.type !== "always" ? [{ condition, unspoilered: [label] }] : [label];

export { fillMessage, formatAlternatives, formatConjunction, gatedSourceLabel, SPOILERED };
export type { LocalizedLabel, SegmentLookups, Segments, SourceSegment };
