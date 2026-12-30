import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import { seasonOrdinal } from "#lib/engine/domain-primitives.js";
import { DAYS_PER_SEASON, SEASONS_PER_YEAR } from "#lib/engine/game-calendar.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { Villager, VillagerId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

interface VillagerRosterEntry extends Villager {
  readonly id: VillagerId;
  readonly name: string;
}

const buildVillagerRoster = (locale: LocaleCode): VillagerRosterEntry[] => {
  const collator = nameCollator(locale);
  const roster: VillagerRosterEntry[] = [];
  for (const [id, villager] of recordEntries(trackerData.villagers)) {
    roster.push({ ...villager, id, name: getName("villagers", id, locale) });
  }
  return roster.toSorted((left, right) => collator.compare(left.name, right.name));
};

/** Order dates in the year, or count forward from a known day across the year boundary. */
const birthdayOffset = (
  birthday: Villager["birthday"],
  today: Pick<WorldDay, "day" | "season">,
): number => {
  const date = seasonOrdinal(birthday.season) * DAYS_PER_SEASON + birthday.day;
  if (today.day === undefined) {
    return date - 1;
  }
  const now = seasonOrdinal(today.season) * DAYS_PER_SEASON + today.day;
  const year = DAYS_PER_SEASON * SEASONS_PER_YEAR;
  return (date - now + year) % year;
};

export { birthdayOffset, buildVillagerRoster };
export type { VillagerRosterEntry };
