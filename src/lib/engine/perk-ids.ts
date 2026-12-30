import type { PerkId, TrackerData } from "#lib/types/tracker-data.js";
import { recordKeys, recordValues } from "#lib/utils/record.js";

/**
 * Every skill tier's perks. Acquisition sources & visibility references that name a perk (`perk`,
 * `perk_drop`, `perkUnlocked`, …) resolve it to its skill, so they accept only these.
 */
const skillPerkIds = (data: Pick<TrackerData, "skills">): PerkId[] =>
  recordValues(data.skills).flatMap((skill) => skill.perkTiers.flatMap((tier) => recordKeys(tier)));

/**
 * Every perk the tracker records in `unlockedPerks`: each skill's perk tiers, then the Mistmare's
 * perks. The game keeps both in one `player.perks` list, so they share one progress set.
 */
const trackedPerkIds = (data: Pick<TrackerData, "mount" | "skills">): PerkId[] => [
  ...skillPerkIds(data),
  ...recordKeys(data.mount.perks),
];

export { skillPerkIds, trackedPerkIds };
