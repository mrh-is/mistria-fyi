import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";

const UNLOCALIZED_PATH_PREFIXES = ["/api", "/sitemap.xml"] as const;

const localeFromPath = (pathname: string): LocaleCode | undefined => {
  const [, segment] = pathname.split("/");
  return LOCALE_CODES.find((locale) => locale === segment);
};

const stripLocale = (pathname: string): string => {
  const locale = localeFromPath(pathname);
  if (!locale) {
    return pathname;
  }
  const bare = pathname.slice(locale.length + 1);
  return bare.startsWith("//") ? pathname : bare || "/";
};

const isUnlocalizedPath = (pathname: string): boolean =>
  UNLOCALIZED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

const localizePath = (pathname: string, locale: LocaleCode): string => {
  const bare = stripLocale(pathname);
  if (isUnlocalizedPath(bare)) {
    return bare;
  }
  return `/${locale}${bare === "/" ? "" : bare}`;
};

const localizeUrl = (url: URL, locale: LocaleCode): URL => {
  const localized = new URL(url);
  localized.pathname = localizePath(url.pathname, locale);
  return localized;
};

export {
  isUnlocalizedPath,
  localeFromPath,
  localizePath,
  localizeUrl,
  stripLocale,
  UNLOCALIZED_PATH_PREFIXES,
};
