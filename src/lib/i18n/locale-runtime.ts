import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";

import { localeFromPath } from "./locale-path.js";

const [BASE_LOCALE] = LOCALE_CODES;
const LOCALE_COOKIE = "mistria-fyi-locale";

const getTextDirection = (_locale?: LocaleCode): "ltr" =>
  // Every supported language is written left-to-right.
  "ltr";

const rememberLocale = (locale: LocaleCode): void => {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  try {
    document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=34560000; SameSite=Lax${secure}`;
  } catch {
    // Opaque origins can still switch the URL even if they cannot store a preference.
  }
};

const isLocale = (value: unknown): value is LocaleCode =>
  LOCALE_CODES.some((locale) => locale === value);

let readServerLocale: (() => LocaleCode | undefined) | undefined;

const setServerLocaleReader = (reader: () => LocaleCode | undefined): void => {
  readServerLocale = reader;
};

let localeOverride: LocaleCode | undefined;
let testLocale: (() => LocaleCode) | undefined;

/** Overrides message lookup for one synchronous call, including any nested lookups. */
const inLocale = <Value>(
  locale: LocaleCode,
  read: () => Value & (Value extends PromiseLike<unknown> ? never : unknown),
): Value => {
  const previous = localeOverride;
  localeOverride = locale;
  try {
    return read();
  } finally {
    localeOverride = previous;
  }
};

const getLocale = (): LocaleCode => {
  const scoped = localeOverride ?? testLocale?.() ?? readServerLocale?.();
  if (scoped) {
    return scoped;
  }
  if (typeof location === "undefined") {
    return BASE_LOCALE;
  }
  return localeFromPath(location.pathname) ?? readLocaleCookie() ?? BASE_LOCALE;
};

const readLocaleCookie = (): LocaleCode | undefined => {
  try {
    const prefix = `${LOCALE_COOKIE}=`;
    const cookie = document.cookie.split(/;\s*/u).find((entry) => entry.startsWith(prefix));
    const value =
      cookie === undefined ? undefined : decodeURIComponent(cookie.slice(prefix.length));
    return isLocale(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/** Allows isolated component tests to supply a locale without navigation. */
const overwriteGetLocale = (reader?: () => LocaleCode): void => {
  testLocale = reader;
};

export {
  BASE_LOCALE,
  getLocale,
  getTextDirection,
  inLocale,
  isLocale,
  LOCALE_COOKIE,
  overwriteGetLocale,
  rememberLocale,
  setServerLocaleReader,
};
