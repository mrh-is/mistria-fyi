import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { Villager, VillagerId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

export interface VillagerRosterEntry extends Villager {
  readonly id: VillagerId;
  readonly name: string;
}

export const buildVillagerRoster = (locale: LocaleCode): VillagerRosterEntry[] => {
  const collator = nameCollator(locale);
  const roster: VillagerRosterEntry[] = [];
  for (const [id, villager] of recordEntries(trackerData.villagers)) {
    roster.push({ ...villager, id, name: getName("villagers", id, locale) });
  }
  return roster.toSorted((left, right) => collator.compare(left.name, right.name));
};
