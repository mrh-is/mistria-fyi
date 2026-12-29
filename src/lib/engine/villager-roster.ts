import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import { recordEntries } from "#lib/utils/record.js";

import type { LocaleCode } from "#lib/types/locale.js";
import type { Villager, VillagerId } from "#lib/types/tracker-data.js";

export interface VillagerRosterEntry extends Villager {
  id: VillagerId;
  name: string;
}

export function buildVillagerRoster(locale: LocaleCode): VillagerRosterEntry[] {
  const collator = nameCollator(locale);
  return recordEntries(trackerData.villagers)
    .map(([id, villager]) => ({ ...villager, id, name: getName("villagers", id, locale) }))
    .toSorted((a, b) => collator.compare(a.name, b.name));
}
