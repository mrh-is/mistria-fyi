import { trackerData } from "#lib/data/index.js";
import { SEASON_ORDER, seasonFromOrdinal } from "#lib/engine/domain-primitives.js";
import { DAYS_PER_SEASON, GAME_DAY, gameDateAt } from "#lib/engine/game-calendar.js";
import type { GameDate } from "#lib/engine/game-calendar.js";
import {
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  getMaxMineFloor,
  getMaxRenownLevel,
  normalizeLevel,
} from "#lib/engine/progress.js";
import { isWeatherInSeason } from "#lib/engine/world-state.js";
import type { Season, Weather } from "#lib/types/tracker-data.js";
import { WEATHERS } from "#lib/types/tracker-data.js";
import { recordKeys } from "#lib/utils/record.js";

import type { SaveSection } from "../save-bundle.js";
import type { Collector } from "./collector.js";
import type { FieldKey } from "./extraction.js";
import { readQuestProgress } from "./quest-readers.js";
import type { SectionReader } from "./section-reader.js";
import { readScalar } from "./section-reader.js";

const extractLevel = (
  fact: Readonly<{ field: FieldKey; key: string; max: number; path: string; raw: unknown }>,
  collector: Collector,
): number | undefined => {
  // ── Numeric levels: mine floor, heart levels, skill levels, renown ──
  // Each fact is normalized into its finite domain (see normalizeLevel). Above-maximum values are
  // clamped and warned about; nonnumeric or negative values are left unknown with a warning; a
  // missing fact is unknown. Import stays additive, so a warned fact never blocks the rest of the
  // save. Renown is the exception and is never warned about (see below).
  const { path, key, raw, max, field } = fact;
  if (raw === undefined) {
    collector.report({ code: "absent", path }, [field]);
    return undefined;
  }
  const { issue, value } = normalizeLevel(raw, max);
  if (!issue) {
    return value;
  }
  // Numbers show as written (NaN, Infinity); anything else as JSON, so "12" reads as text.
  const shown = typeof raw === "number" ? String(raw) : JSON.stringify(raw);
  collector.report({ code: "level", issue, key, max, value: shown }, [field]);
  return issue === "above-max" ? value : undefined;
};

const readMineFloor = (gamedata: SectionReader, collector: Collector) => {
  // Mine floor (from gamedata.json → maximum_mines_level). The elevator adds one to this zero-based
  // index, including an untouched new game's zero. DungeonRunner only takes max(previous,
  // current_floor), so first entry still stores zero. Normalize the stored domain before adding the
  // offset; a missing or invalid index stays unknown.
  const raw = gamedata.value("maximum_mines_level");
  const mineIndex = extractLevel(
    {
      field: "mineFloor",
      key: "maximum_mines_level",
      max: getMaxMineFloor() - 1,
      path: "gamedata.maximum_mines_level",
      raw,
    },
    collector,
  );
  return mineIndex === undefined ? undefined : mineIndex + 1;
};

const readFactLevels = (
  facts: SaveSection,
  levelType: Readonly<{ field: FieldKey; ids: readonly string[]; max: number; suffix: string }>,
  collector: Collector,
) => {
  const { ids, suffix, max, field } = levelType;
  const levels: Record<string, number> = {};
  for (const id of ids) {
    const key = `${id}${suffix}`;
    const level = extractLevel(
      { field, key, max, path: `gamedata.t2_world_facts.${key}`, raw: facts[key] },
      collector,
    );
    if (level !== undefined && level > 0) {
      levels[id] = level;
    }
  }
  return levels;
};

const readRenown = (facts: SaveSection, collector: Collector) => {
  // Renown: clamped silently above its maximum, matching backup restore. Nothing in ordinary
  // play produces an out-of-domain value, so a warning would only be noise; a value that isn't a
  // level is still recorded as a diagnostic.
  const path = "gamedata.t2_world_facts.renown";
  if (facts.renown === undefined) {
    collector.report({ code: "absent", path }, ["renown", "questStates"]);
    return;
  }
  const normalized = normalizeLevel(facts.renown, getMaxRenownLevel());
  if (normalized.issue && normalized.issue !== "above-max") {
    collector.report({ code: "invalid-value", path }, ["renown", "questStates"]);
    return;
  }
  return normalized.value;
};

const readWorldLevels = (facts: SaveSection | undefined, collector: Collector) => {
  if (!facts) {
    return { heartLevels: undefined, renown: undefined, skillLevels: undefined };
  }
  // "{villager}_heart_level" & "{skill}_level" keys
  const heartLevels = readFactLevels(
    facts,
    {
      field: "heartLevels",
      ids: recordKeys(trackerData.villagers),
      max: MAX_HEART_LEVEL,
      suffix: "_heart_level",
    },
    collector,
  );
  const skillLevels = readFactLevels(
    facts,
    {
      field: "skillLevels",
      ids: recordKeys(trackerData.skills),
      max: MAX_SKILL_LEVEL,
      suffix: "_level",
    },
    collector,
  );
  return { heartLevels, renown: readRenown(facts, collector), skillLevels };
};

const readCalendar = (gamedata: SectionReader, collector: Collector) => {
  // ── Reached season (from gamedata.json → date timestamp) ──
  const date = readScalar(
    gamedata.value("date"),
    {
      field: "reachedSeason",
      isValid: (raw): raw is number => typeof raw === "number" && Number.isFinite(raw) && raw >= 0,
      path: "gamedata.date",
    },
    collector,
  );
  const reachedSeason = date === undefined ? undefined : deriveReachedSeason(date);

  // ── Today (from gamedata.json → date & weather.forecast) ──
  const today = date === undefined ? undefined : gameDateAt(date);
  const weatherSection = gamedata.record("weather", ["weather"]);
  const weather =
    today === undefined || weatherSection === undefined
      ? undefined
      : readTodaysWeather(weatherSection.forecast, today, collector);
  return { reachedSeason, today, weather };
};

const readWorldProgress = (
  {
    player,
    gamedata,
    quests,
  }: Readonly<{ gamedata: SectionReader; player: SectionReader; quests: SectionReader }>,
  facts: SaveSection | undefined,
  collector: Collector,
) => {
  const mineFloor = readMineFloor(gamedata, collector);
  const levels = readWorldLevels(facts, collector);
  // ── Has upper floor (from player.json → upper_floor) ──
  const hasUpperFloor = readScalar(
    player.value("upper_floor"),
    {
      field: "hasUpperFloor",
      isValid: (raw): raw is boolean => typeof raw === "boolean",
      path: "player.upper_floor",
    },
    collector,
  );
  const { reachedSeason, today, weather } = readCalendar(gamedata, collector);
  const { foundQuests, questStates } = readQuestProgress(
    quests,
    { facts, renown: levels.renown },
    collector,
  );
  return {
    foundQuests,
    today,
    values: { ...levels, hasUpperFloor, mineFloor, questStates, reachedSeason },
    weather,
  };
};

const isWeather = (raw: unknown): raw is Weather => (WEATHERS as readonly unknown[]).includes(raw);

/**
 * Today's entry in `gamedata.weather.forecast`, which holds one weather for each day of the season.
 * The game's load menu reads it the same way. Weather the season can't have counts as unreadable.
 */
const readTodaysWeather = (
  forecast: unknown,
  today: GameDate,
  collector: Collector,
): undefined | Weather => {
  const path = "gamedata.weather.forecast";
  if (forecast === undefined) {
    collector.report({ code: "absent", path }, ["weather"]);
    return undefined;
  }
  const raw: unknown = Array.isArray(forecast) ? forecast[today.day - 1] : undefined;
  if (!isWeather(raw) || !isWeatherInSeason(raw, today.season)) {
    collector.report({ code: "invalid-value", path }, ["weather"]);
    return undefined;
  }
  return raw;
};

const GAME_SEASON = DAYS_PER_SEASON * GAME_DAY;

const deriveReachedSeason = (date: unknown): Season => {
  if (typeof date !== "number" || date < 0) {
    return "spring";
  }
  const seasonIndex = Math.floor(date / GAME_SEASON) % SEASON_ORDER.length;
  if (date >= SEASON_ORDER.length * GAME_SEASON) {
    return "winter";
  }
  return seasonFromOrdinal(seasonIndex);
};

export { readWorldProgress };
