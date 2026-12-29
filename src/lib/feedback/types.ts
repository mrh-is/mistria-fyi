/**
 * Stable, locale-independent keys for what a report is about. They land in GitHub issue titles &
 * bodies, so they never come from a localized name (and never vary between "pet skin" & "pet
 * skins" for the same concept).
 */
const REPORT_CATEGORIES = [
  "almanac",
  "almanac-item",
  "animal",
  "animal-cosmetics",
  "animal-variants",
  "craving-quest",
  "cosmetic",
  "cosmetic-slot",
  "mines",
  "mount-appearance",
  "mount-appearances",
  "mount-perk",
  "museum-item",
  "museum-set",
  "museum-wing",
  "pet-cosmetic",
  "pet-cosmetics",
  "pet-skin",
  "pet-skins",
  "quest",
  "quest-section",
  "rank",
  "recipe",
  "recipe-category",
  "renown",
  "skill",
  "spell",
  "villager",
] as const;

type ReportCategory = (typeof REPORT_CATEGORIES)[number];

interface ReportTarget {
  readonly category: ReportCategory;
  readonly displayName: string;
  readonly entityId?: string;
  readonly extra?: Readonly<Record<string, number | string>>;
  readonly page: string;
}

const isReportCategory = (value: string): value is ReportCategory =>
  (REPORT_CATEGORIES as readonly string[]).includes(value);

export { isReportCategory, REPORT_CATEGORIES };
export type { ReportCategory, ReportTarget };
