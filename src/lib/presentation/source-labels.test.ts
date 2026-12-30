import { beforeEach, describe, expect, it } from "vitest";

import { buildSourceChecklist } from "#lib/controllers/source-checklist.js";
import { trackerData } from "#lib/data/index.js";
import { NAME_CHUNKS, loadNames } from "#lib/data/names.js";
import { projectSourceGroups } from "#lib/presentation/source-groups.js";
import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";

import { compareSourceSections, sourceSectionLabel } from "./source-labels.js";

const sectionsFor = (locale: LocaleCode) =>
  projectSourceGroups(
    buildSourceChecklist(userState.progressContext, locale),
    userState.progressContext,
  );

const lookupsFor = (locale: LocaleCode) =>
  buildBaseSegmentLookups(computeSpoileredStoreIds(userState.progressionState), locale);

const isGatedPerk = (
  section: ReturnType<typeof sectionsFor>[number],
  lookups: ReturnType<typeof lookupsFor>,
): boolean =>
  section.source?.type === "perk" &&
  sourceSectionLabel(section, lookups, userState.progressionState).spoilered;

const sectionNamed = (sections: ReturnType<typeof sectionsFor>, id: string) =>
  requireFixture(
    sections.find((candidate) => candidate.id === id),
    `Missing section ${id}`,
  );

/** A festival's section with its date, or nothing for any other section. */
const datedFestival = (section: ReturnType<typeof sectionsFor>[number]) => {
  const { id, source } = section;
  return source && "festivalId" in source
    ? [{ date: trackerData.festivals[source.festivalId].date, name: id, section }]
    : [];
};

const isFestivalLetter = ({ source }: ReturnType<typeof sectionsFor>[number]): boolean =>
  source?.type === "reach_day" && "festivalId" in source;

describe("source labels", () => {
  beforeEach(() => {
    userState.resetAll();
  });

  it("names a letter dated by a festival as a letter, not as the festival", () => {
    const names = sectionsFor("en")
      .filter((section) => isFestivalLetter(section))
      .map(
        (section) => sourceSectionLabel(section, lookupsFor("en"), userState.progressionState).name,
      );

    expect(names).not.toHaveLength(0);
    expect(names.every((name) => name.startsWith("Receive in a letter after reaching"))).toBe(true);
  });

  it("retains the localized source name behind the spoiler mask for an explicit reveal", () => {
    const sections = sectionsFor("en");
    const lookups = lookupsFor("en");
    const gated = requireFixture(
      sections.find((section) => isGatedPerk(section, lookups)),
      "No gated perk fixture",
    );
    const hidden = sourceSectionLabel(gated, lookups, userState.progressionState);

    expect(hidden.spoilered).toBe(true);

    userState.toggleShowSpoilers();
    const updated = sectionNamed(sectionsFor("en"), gated.id);
    const revealed = sourceSectionLabel(updated, lookups, userState.progressionState);

    expect(hidden.name).toBe(revealed.name);
  });

  it.each(LOCALE_CODES)(
    "resolves every source label in %s, with hidden sources redacted",
    async (locale) => {
      await loadNames(locale, NAME_CHUNKS);
      const sections = sectionsFor(locale);

      expect(sections.length).toBeGreaterThan(100);

      const lookups = lookupsFor(locale);
      const labels = sections.map((section) =>
        sourceSectionLabel(section, lookups, userState.progressionState),
      );

      expect(labels.every(({ name }) => name.length > 0)).toBe(true);

      const wheedle = sections.find((candidate) => candidate.id === "store-wheedle");

      expect(wheedle).toBeDefined();

      const wheedleSection = requireFixture(wheedle, "Missing Wheedle source");

      expect(
        sourceSectionLabel(wheedleSection, lookups, userState.progressionState).spoilered,
      ).toBe(true);
    },
  );

  it("orders biomes by depth, and keeps a finished section in place", () => {
    const sections = sectionsFor("en");
    const wrap = (id: string) => ({ name: id, section: sectionNamed(sections, id) });
    const biomes = trackerData.mines.biomes.map(({ id }) => wrap(`mine-${id}`));

    expect(
      biomes
        .toReversed()
        .toSorted((left, right) => compareSourceSections(left, right, { locale: "en" })),
    ).toStrictEqual(biomes);

    const [first, second] = biomes;

    expect(
      // Finishing a section doesn't reorder its list while it waits to move to the completed list.
      compareSourceSections({ ...first, section: { ...first.section, state: "done" } }, second, {
        locale: "en",
      }),
    ).toBeLessThan(0);
  });

  it("orders the next festival before one already past this year", () => {
    const festivals = sectionsFor("en")
      .flatMap((section) => datedFestival(section))
      .toSorted((left, right) => compareSourceSections(left, right, { locale: "en" }));

    expect(festivals.length).toBeGreaterThan(1);

    const [earliest, later] = festivals;

    expect(
      compareSourceSections(later, earliest, { locale: "en", today: later.date }),
    ).toBeLessThan(0);
  });
});
