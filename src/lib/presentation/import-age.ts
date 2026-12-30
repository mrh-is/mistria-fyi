import {
  MS_PER_SECOND,
  SECONDS_PER_DAY,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
} from "#lib/utils/units.js";
/** Relative import time, refreshed by the UI. Future device-clock timestamps display as now. */
export const formatImportAge = (importedAt: number, now: number, locale: string): string => {
  const seconds = Math.max(0, Math.floor((now - importedAt) / MS_PER_SECOND));
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (seconds < SECONDS_PER_MINUTE) {
    return formatter.format(0, "second");
  }
  if (seconds < SECONDS_PER_HOUR) {
    return formatter.format(-Math.floor(seconds / SECONDS_PER_MINUTE), "minute");
  }
  if (seconds < SECONDS_PER_DAY) {
    return formatter.format(-Math.floor(seconds / SECONDS_PER_HOUR), "hour");
  }
  return formatter.format(-Math.floor(seconds / SECONDS_PER_DAY), "day");
};
