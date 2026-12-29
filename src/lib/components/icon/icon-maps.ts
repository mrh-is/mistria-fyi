import type { Icon } from "@tabler/icons-svelte-runes";
import IconArchive from "@tabler/icons-svelte-runes/icons/archive";
import IconBabyCarriage from "@tabler/icons-svelte-runes/icons/baby-carriage";
import IconBook from "@tabler/icons-svelte-runes/icons/book";
import IconBook2 from "@tabler/icons-svelte-runes/icons/book-2";
import IconBug from "@tabler/icons-svelte-runes/icons/bug";
import IconBuildingBank from "@tabler/icons-svelte-runes/icons/building-bank";
import IconChevronRight from "@tabler/icons-svelte-runes/icons/chevron-right";
import IconCircle from "@tabler/icons-svelte-runes/icons/circle";
import IconCircleCheck from "@tabler/icons-svelte-runes/icons/circle-check";
import IconCircleDashed from "@tabler/icons-svelte-runes/icons/circle-dashed";
import IconClock from "@tabler/icons-svelte-runes/icons/clock";
import IconCloudRain from "@tabler/icons-svelte-runes/icons/cloud-rain";
import IconCloudSnow from "@tabler/icons-svelte-runes/icons/cloud-snow";
import IconCloudStorm from "@tabler/icons-svelte-runes/icons/cloud-storm";
import IconCoins from "@tabler/icons-svelte-runes/icons/coins";
import IconConfetti from "@tabler/icons-svelte-runes/icons/confetti";
import IconCrown from "@tabler/icons-svelte-runes/icons/crown";
import IconDiamond from "@tabler/icons-svelte-runes/icons/diamond";
import IconEgg from "@tabler/icons-svelte-runes/icons/egg";
import IconFileText from "@tabler/icons-svelte-runes/icons/file-text";
import IconFish from "@tabler/icons-svelte-runes/icons/fish";
import IconFishHook from "@tabler/icons-svelte-runes/icons/fish-hook";
import IconFlower from "@tabler/icons-svelte-runes/icons/flower";
import IconHeart from "@tabler/icons-svelte-runes/icons/heart";
import IconHelmet from "@tabler/icons-svelte-runes/icons/helmet";
import IconLeaf from "@tabler/icons-svelte-runes/icons/leaf";
import IconLock from "@tabler/icons-svelte-runes/icons/lock";
import IconMail from "@tabler/icons-svelte-runes/icons/mail";
import IconMovie from "@tabler/icons-svelte-runes/icons/movie";
import IconNotebook from "@tabler/icons-svelte-runes/icons/notebook";
import IconOctagon from "@tabler/icons-svelte-runes/icons/octagon";
import IconPaw from "@tabler/icons-svelte-runes/icons/paw";
import IconPick from "@tabler/icons-svelte-runes/icons/pick";
import IconSalad from "@tabler/icons-svelte-runes/icons/salad";
import IconShirt from "@tabler/icons-svelte-runes/icons/shirt";
import IconShoppingCart from "@tabler/icons-svelte-runes/icons/shopping-cart";
import IconShovel from "@tabler/icons-svelte-runes/icons/shovel";
import IconSkull from "@tabler/icons-svelte-runes/icons/skull";
import IconSnowflake from "@tabler/icons-svelte-runes/icons/snowflake";
import IconSparkles from "@tabler/icons-svelte-runes/icons/sparkles";
import IconSpiral from "@tabler/icons-svelte-runes/icons/spiral";
import IconStar from "@tabler/icons-svelte-runes/icons/star";
import IconSun from "@tabler/icons-svelte-runes/icons/sun";
import IconSunLow from "@tabler/icons-svelte-runes/icons/sun-low";
import IconSword from "@tabler/icons-svelte-runes/icons/sword";
import IconToolsKitchen from "@tabler/icons-svelte-runes/icons/tools-kitchen";
import IconToolsKitchen2 from "@tabler/icons-svelte-runes/icons/tools-kitchen-2";
import IconTree from "@tabler/icons-svelte-runes/icons/tree";
import IconTrophy from "@tabler/icons-svelte-runes/icons/trophy";
import IconWheat from "@tabler/icons-svelte-runes/icons/wheat";
import IconWind from "@tabler/icons-svelte-runes/icons/wind";
import IconX from "@tabler/icons-svelte-runes/icons/x";

import type { SourceFilterId } from "#lib/data/source-filters.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import type { Source } from "#lib/types/acquisition.js";
import type { Season, Weather } from "#lib/types/tracker-data.js";
import type { QuestState } from "#lib/types/user-progress.js";

type AppIcon = Icon;

interface IconProps {
  readonly class?: string;
  readonly color?: string;
  readonly [key: string]: unknown;
  readonly size?: number | string;
  readonly stroke?: number | string;
}

// ── Source ──────────────────────────────────────────────────────────────────

const SOURCE_ICON: Record<Source["type"], Icon> = {
  // Types from item/cosmetic acquisition sources only
  animal_product: IconEgg,
  artifact_dig: IconShovel,
  artifact_replicator: IconDiamond,
  bait_fish: IconFish,
  // Shared types (present in both old recipe sources and item/cosmetic sources)
  breed: IconBabyCarriage,
  bug_catch: IconBug,
  chicken_statue: IconCoins,
  crop: IconWheat,
  cutscene: IconMovie,
  date: IconHeart,
  date_inspiration: IconHeart,
  date_inspiration_drop: IconHeart,
  default: IconCircleCheck,
  dive: IconSpiral,
  donate_item: IconMail,
  engagement: IconHeart,
  equipment: IconSword,
  festival: IconConfetti,
  festival_activity: IconConfetti,
  fish: IconFish,
  fish_trap: IconFishHook,
  forage: IconSalad,
  horse_statue: IconCoins,
  letter: IconMail,
  lost_and_found: IconArchive,
  mine: IconPick,
  mine_fish: IconFish,
  mine_floor: IconPick,
  mines_chest: IconPick,
  mines_dig_site: IconPick,
  monster: IconSkull,
  monster_feed: IconToolsKitchen,
  museum_donation: IconBuildingBank,
  perk: IconSparkles,
  perk_drop: IconSparkles,
  proposal: IconHeart,
  quest: IconFileText,
  reach_day: IconMail,
  recipe: IconToolsKitchen2,
  renown: IconCrown,
  ritual_chamber: IconSparkles,
  scroll_bundle: IconShoppingCart,
  secret_chest: IconArchive,
  ship_item: IconMail,
  spouseGift: IconHeart,
  station: IconHelmet,
  store: IconShoppingCart,
  treasure_chest: IconFishHook,
  tree: IconTree,
  upgrade: IconHelmet,
  wedding: IconHeart,
  wishing_well: IconCoins,
};

const SOURCE_FILTER_ICON: Record<SourceFilterId, Icon> = {
  chests: IconArchive,
  crafting: IconToolsKitchen2,
  dating: IconHeart,
  farming: IconWheat,
  festivals: IconConfetti,
  fishing: IconFishHook,
  gathering: IconSalad,
  mines: IconPick,
  museum: IconBuildingBank,
  offerings: IconCoins,
  perks: IconSparkles,
  progress: IconFileText,
  stores: IconShoppingCart,
};

// ── Season ──────────────────────────────────────────────────────────────────

const SEASON_ICON: Record<Season, Icon> = {
  fall: IconLeaf,
  spring: IconFlower,
  summer: IconSun,
  winter: IconSnowflake,
};

// ── Weather ─────────────────────────────────────────────────────────────────

const restrictionWeatherIcon = (weather: Weather, seasons: readonly Season[]): Icon => {
  if (weather === "calm") {
    return IconSunLow;
  }
  if (weather === "special") {
    return IconWind;
  }
  if (weather === "heavy_inclement") {
    return IconCloudStorm;
  }
  if (seasons.length === 1 && seasons[0] === "winter") {
    return IconCloudSnow;
  }
  return IconCloudRain;
};

const weatherIcon = (weather: Weather, season: Season): Icon => {
  if (weather === "calm") {
    return IconSunLow;
  }
  if (weather === "special") {
    return IconWind;
  }
  if (weather === "heavy_inclement") {
    return IconCloudStorm;
  }
  if (season === "winter") {
    return IconCloudSnow;
  }
  return IconCloudRain;
};

// ── Category ────────────────────────────────────────────────────────────────

const CATEGORY_ICON: Record<"all" | "complete" | CategoryKey, Icon> = {
  all: IconNotebook,
  almanac: IconBook2,
  animals: IconPaw,
  complete: IconTrophy,
  cosmetics: IconShirt,
  mines: IconPick,
  museum: IconBuildingBank,
  quests: IconFileText,
  recipes: IconToolsKitchen2,
  renown: IconCrown,
  skills: IconBook,
  villagers: IconHeart,
};

// ── Completion ──────────────────────────────────────────────────────────────

const COMPLETION_ICON: Record<QuestState, Icon> = {
  completed: IconCircleCheck,
  none: IconCircleDashed,
  obtained: IconCircle,
};

// ── Restriction ─────────────────────────────────────────────────────────────

const RESTRICTION_ICON = {
  clock: IconClock,
  lock: IconLock,
} as const satisfies Record<string, Icon>;

// ── ProgressMark ────────────────────────────────────────────────────────────

type ProgressMarkType = "relationship_dateable" | "relationship_platonic" | "town_rank";

const PROGRESS_MARK_ICON: Record<ProgressMarkType, Icon> = {
  relationship_dateable: IconHeart,
  relationship_platonic: IconOctagon,
  town_rank: IconStar,
};

// ── UI ──────────────────────────────────────────────────────────────────────

type UIIconType = "disclosure" | "dismiss";

const UI_ICON: Record<UIIconType, Icon> = {
  disclosure: IconChevronRight,
  dismiss: IconX,
};

export {
  CATEGORY_ICON,
  COMPLETION_ICON,
  PROGRESS_MARK_ICON,
  RESTRICTION_ICON,
  restrictionWeatherIcon,
  SEASON_ICON,
  SOURCE_FILTER_ICON,
  SOURCE_ICON,
  UI_ICON,
  weatherIcon,
};
export type { AppIcon, IconProps, ProgressMarkType, UIIconType };
