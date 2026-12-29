import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { NAME_CHUNKS, loadNames } from "#lib/data/names.js";
import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
import { buildSourceSegments } from "#lib/sources/source-segments.js";
import type { SegmentLookups, SourceSegment } from "#lib/sources/source-segments/segments.js";
import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

await Promise.all(LOCALE_CODES.map((locale) => loadNames(locale, NAME_CHUNKS)));

interface SourcedEntity {
  entity: { sources: Source[]; visibility?: VisibilityCondition };
  path: string;
}

interface UnsupportedPredicateDiagnostic {
  entityId: string;
  entityKind: string;
  predicate: string;
  sourceIndex: number;
}

const SOURCE_TYPES: Record<Source["type"], true> = {
  animal_product: true,
  artifact_dig: true,
  artifact_replicator: true,
  bait_fish: true,
  breed: true,
  bug_catch: true,
  chicken_statue: true,
  crop: true,
  cutscene: true,
  date: true,
  date_inspiration: true,
  date_inspiration_drop: true,
  default: true,
  dive: true,
  donate_item: true,
  engagement: true,
  equipment: true,
  festival: true,
  festival_activity: true,
  fish: true,
  fish_trap: true,
  forage: true,
  horse_statue: true,
  letter: true,
  lost_and_found: true,
  mine: true,
  mine_fish: true,
  mine_floor: true,
  mines_chest: true,
  mines_dig_site: true,
  monster: true,
  monster_feed: true,
  museum_donation: true,
  perk: true,
  perk_drop: true,
  proposal: true,
  quest: true,
  reach_day: true,
  recipe: true,
  renown: true,
  ritual_chamber: true,
  scroll_bundle: true,
  secret_chest: true,
  ship_item: true,
  spouseGift: true,
  station: true,
  store: true,
  treasure_chest: true,
  tree: true,
  upgrade: true,
  wedding: true,
  wishing_well: true,
};

const collectGamePredicates = (
  condition: AvailabilityCondition | undefined,
): { predicate: string }[] => {
  if (!condition) {
    return [];
  }
  switch (condition.type) {
    case "all":
    case "any": {
      return condition.conditions.flatMap(collectGamePredicates);
    }
    case "always":
    case "dateUnlocked":
    case "hasUpperFloor":
    case "heartLevel":
    case "isDating":
    case "itemAcquired":
    case "mineFloor":
    case "perkUnlocked":
    case "quest":
    case "reachedSeason":
    case "renownLevel":
    case "season":
    case "skillLevel":
    case "time":
    case "weather": {
      return [];
    }
    case "gamePredicate": {
      return [{ predicate: condition.predicate }];
    }
    case "not": {
      return collectGamePredicates(condition.condition);
    }
  }
};

const collectSourcedEntities = (value: unknown, path = "trackerData"): SourcedEntity[] => {
  if (Array.isArray(value)) {
    return value.flatMap((child, index) =>
      collectSourcedEntities(child, `${path}[${String(index)}]`),
    );
  }
  if (!isRecord(value)) {
    return [];
  }

  if (Array.isArray(value.sources) && value.sources.length > 0) {
    expect(value.sources.every(isSource), `${path}.sources`).toBe(true);

    return [
      {
        entity: value as { sources: Source[]; visibility?: VisibilityCondition },
        path,
      },
    ];
  }

  return Object.entries(value).flatMap(([key, child]) =>
    collectSourcedEntities(child, `${path}.${key}`),
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSource = (value: unknown): value is Source =>
  isRecord(value) && typeof value.type === "string" && Object.hasOwn(SOURCE_TYPES, value.type);

const pathIdentity = (path: string): { entityId: string; entityKind: string } => {
  const parts = path.split(".");
  return {
    entityId: parts.at(-1) ?? path,
    entityKind: parts.slice(1, -1).join("."),
  };
};

const segmentProblems = (segments: readonly SourceSegment[]): string[] => {
  const problems: string[] = [];
  if (segments.length === 0) {
    problems.push("empty segment list");
  }
  const checkSegment = (segment: SourceSegment): void => {
    if (typeof segment === "string") {
      if (segment.length === 0) {
        problems.push("empty string segment");
      }
      return;
    }
    if ("spoilered" in segment && segment.spoilered === true) {
      return;
    }
    problems.push(...segmentProblems(segment.unspoilered));
    if (segment.spoilered) {
      problems.push(...segmentProblems(segment.spoilered));
    }
  };
  for (const segment of segments) {
    checkSegment(segment);
  }
  return problems;
};

/** What's wrong with a source's segments, including an error that stops them being built. */
const renderProblems = (source: Source, lookups: SegmentLookups): string[] => {
  try {
    return segmentProblems(buildSourceSegments(source, lookups));
  } catch (error) {
    return [String(error)];
  }
};

const lookupProblems = (
  source: Source,
  baseLookups: ReturnType<typeof buildBaseSegmentLookups>,
): string[] => {
  const problems: string[] = [];
  if (
    (source.type === "mine" || source.type === "mines_chest" || source.type === "mines_dig_site") &&
    !baseLookups.biomes.some(({ id }) => id === source.biomeId)
  ) {
    problems.push(`unknown biome ${source.biomeId}`);
  }
  if ("perkId" in source && source.perkId !== undefined && !baseLookups.perks[source.perkId]) {
    problems.push(`unknown perk ${source.perkId}`);
  }
  if (
    source.type === "quest" &&
    (source.questType ?? baseLookups.questTypes[source.questId]) === undefined
  ) {
    problems.push(`unknown quest ${source.questId}`);
  }
  if ("storeId" in source && source.storeId !== undefined && !baseLookups.stores[source.storeId]) {
    problems.push(`unknown store ${source.storeId}`);
  }
  return problems;
};

const sourcedEntities = collectSourcedEntities(trackerData);

const checkSourceName = (
  source: (typeof sourcedEntities)[number]["entity"]["sources"][number],
  lookups: ReturnType<typeof buildBaseSegmentLookups>,
  check: (table: Partial<Record<string, string>>, kind: string, id: string) => void,
): void => {
  if (source.type === "animal_product" && source.animalId !== undefined) {
    check(lookups.animalNames, "animal", source.animalId);
    return;
  }

  checkSourceLocations(source, lookups, check);
  checkSpecialSourceName(source, lookups, check);
};

const checkSourceLocations = (
  source: Parameters<typeof checkSourceName>[0],
  lookups: Parameters<typeof checkSourceName>[1],
  check: Parameters<typeof checkSourceName>[2],
): void => {
  if (source.type === "artifact_dig" || source.type === "bug_catch" || source.type === "forage") {
    for (const id of source.locationIds ?? []) {
      check(lookups.locationNames, "location", id);
    }
  }

  if (source.type === "dive" || source.type === "fish") {
    for (const id of source.waterTypes ?? []) {
      check(lookups.waterNames, "water", id);
    }
  }
};

const missingSourceNames = (locale: (typeof LOCALE_CODES)[number]): Set<string> => {
  const lookups = buildBaseSegmentLookups(new Set(), locale);
  const missing = new Set<string>();
  const check = (table: Partial<Record<string, string>>, kind: string, id: string) => {
    if (table[id] === undefined) {
      missing.add(`${kind}:${id}`);
    }
  };

  for (const { entity } of sourcedEntities) {
    for (const source of entity.sources) {
      checkSourceName(source, lookups, check);
    }
  }

  return missing;
};

const checkSpecialSourceName = (
  source: Parameters<typeof checkSourceName>[0],
  lookups: Parameters<typeof checkSourceName>[1],
  check: Parameters<typeof checkSourceName>[2],
): void => {
  if ((source.type === "monster" || source.type === "monster_feed") && source.monsterId !== "any") {
    check(lookups.monsterNames, "monster", source.monsterId);
  }
  if (source.type === "museum_donation") {
    check(lookups.museumWingNames, "wing", source.wingId);
  }
  if (source.type === "scroll_bundle") {
    check(lookups.itemNames, "item", source.bundleItemId);
  }
  if (source.type === "station") {
    check(lookups.stationNames, "station", source.stationId);
  }
};

const unsupportedSourcePredicates = (): UnsupportedPredicateDiagnostic[] => {
  // Native letter requirements that the app cannot evaluate remain explicit unknown gates.
  const preservedLetterPredicates = new Set([
    "acquired_item",
    "baby_is_due",
    "completed_quest",
    "is_player_birthday",
    "is_spouse",
    "reached_renown_level",
    "world_fact_is",
  ]);
  const diagnostics: UnsupportedPredicateDiagnostic[] = sourcedEntities
    .flatMap(({ entity, path }) => {
      const { entityId, entityKind } = pathIdentity(path);
      return entity.sources.flatMap((source, sourceIndex) =>
        collectGamePredicates("availability" in source ? source.availability : undefined)
          .filter(
            ({ predicate }) =>
              source.type !== "letter" || !preservedLetterPredicates.has(predicate),
          )
          .map(({ predicate }) => ({ entityId, entityKind, predicate, sourceIndex })),
      );
    })
    .toSorted(
      (left, right) =>
        left.predicate.localeCompare(right.predicate) ||
        left.entityKind.localeCompare(right.entityKind) ||
        left.entityId.localeCompare(right.entityId) ||
        left.sourceIndex - right.sourceIndex,
    );

  return diagnostics;
};

describe("generated source rendering contract", () => {
  const paths = sourcedEntities.map(({ path }) => path);
  const baseLookups = buildBaseSegmentLookups(new Set(), "en");

  it.each([
    "trackerData.items.",
    "trackerData.recipes.",
    "trackerData.cosmetics.",
    "trackerData.mines.spells.",
    "trackerData.mount.appearances.",
    "trackerData.pets.cosmetics.",
    "trackerData.pets.skins.",
  ])("discovers source-bearing entities under %s", (prefix) => {
    const pattern = new RegExp(`^${RegExp.escape(prefix)}`, "u");

    expect(paths).toContainEqual(expect.stringMatching(pattern));
  });

  it("discovers animal cosmetics recursively", () => {
    expect(paths).toContainEqual(expect.stringMatching(/^trackerData\.animals\..*\.cosmetics\./u));
  });

  it("renders every generated source and resolves every formatter reference", () => {
    for (const { entity, path } of sourcedEntities) {
      for (const [index, source] of entity.sources.entries()) {
        const context = `${path} source[${String(index)}] ${JSON.stringify(source)}`;

        expect([context, lookupProblems(source, baseLookups)]).toStrictEqual([context, []]);

        const problems = renderProblems(source, {
          ...baseLookups,
          entityVisibility: entity.visibility,
        });

        expect([context, problems]).toStrictEqual([context, []]);
      }
    }
  });

  it.each(LOCALE_CODES.filter((locale) => locale !== "en"))(
    "renders every generated source in %s",
    (locale) => {
      const lookups = buildBaseSegmentLookups(new Set(), locale);
      for (const { entity, path } of sourcedEntities) {
        for (const [index, source] of entity.sources.entries()) {
          const context = `${locale} ${path} source[${String(index)}] ${JSON.stringify(source)}`;
          const problems = renderProblems(source, {
            ...lookups,
            entityVisibility: entity.visibility,
          });

          expect([context, problems]).toStrictEqual([context, []]);
        }
      }
    },
  );

  it.each(LOCALE_CODES)("resolves every source name reference in %s", (locale) => {
    const missing = missingSourceNames(locale);

    expect([...missing].toSorted()).toStrictEqual([]);
  });

  it("has no unexpected unsupported predicate diagnostics", () => {
    const diagnostics = unsupportedSourcePredicates();

    expect(diagnostics).toStrictEqual([]);
  });
});
