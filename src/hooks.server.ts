import { AsyncLocalStorage } from "node:async_hooks";

import { sequence } from "@sveltejs/kit/hooks";
import type { Handle } from "@sveltejs/kit/hooks";

import { BARE_PATHS, renderBarePathStub } from "#lib/i18n/bare-path-stub.js";
import { isUnlocalizedPath, localeFromPath } from "#lib/i18n/locale-path.js";
import {
  BASE_LOCALE,
  LOCALE_COOKIE,
  getTextDirection,
  isLocale,
  setServerLocaleReader,
} from "#lib/i18n/locale-runtime.js";
import { withSecurityHeaders } from "#lib/security/security-headers.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";

const LOCALES_BY_LOWERCASE = new Map(LOCALE_CODES.map((locale) => [locale.toLowerCase(), locale]));
const requestLocale = new AsyncLocalStorage<LocaleCode>();
setServerLocaleReader(() => requestLocale.getStore());

/**
 * The path with its first segment in canonical locale casing (`/zh-hans/almanac` →
 * `/zh-Hans/almanac`), or undefined if that segment isn't a miscased locale. Locale matching is
 * case-sensitive, and retyped or normalized links often lowercase it.
 */
const canonicalLocalePath = (pathname: string): string | undefined => {
  const [, firstSegment = "", ...rest] = pathname.split("/");
  if (isLocale(firstSegment)) {
    return undefined;
  }
  const locale = LOCALES_BY_LOWERCASE.get(firstSegment.toLowerCase());
  return locale === undefined ? undefined : ["", locale, ...rest].join("/");
};

const BARE_PATH_SET: ReadonlySet<string> = new Set(BARE_PATHS);

/**
 * Production serves every bare path (e.g. `/almanac`) as a static stub that picks the locale in
 * the browser, and fixes a miscased locale prefix with `_redirects` (`src/lib/build/
 * bare-path-stubs.ts`); there, only `/api` & some unknown paths reach this Worker. The dev server
 * has neither file, so this serves the same stub and the same redirect, keeping every bare URL
 * landing on the right locale's page wherever the app runs. An unknown bare path falls through to
 * the not-found page.
 */
const barePathStub: Handle = ({ event, resolve }) => {
  const { pathname } = event.url;

  if (isUnlocalizedPath(pathname) || localeFromPath(pathname)) {
    return resolve(event);
  }

  // Locale URLs are a public contract in BCP 47 casing; other casings redirect there permanently.
  const canonicalPath = canonicalLocalePath(pathname);
  if (canonicalPath !== undefined) {
    return new Response(undefined, {
      headers: { location: `${canonicalPath}${event.url.search}` },
      status: 308,
    });
  }

  if (!BARE_PATH_SET.has(pathname)) {
    return resolve(event);
  }
  return new Response(renderBarePathStub(pathname), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
};

const localizedHandle: Handle = ({ event, resolve }) => {
  const preference = event.cookies.get(LOCALE_COOKIE);
  const locale =
    localeFromPath(event.url.pathname) ?? (isLocale(preference) ? preference : BASE_LOCALE);
  return requestLocale.run(locale, () =>
    resolve(event, {
      transformPageChunk: ({ html }) =>
        html.replace("%lang%", locale).replace("%dir%", getTextDirection(locale)),
    }),
  );
};

/**
 * Cloudflare applies `_headers` to static files only, never to the Worker's responses. Responses
 * passing through this hook (`/api` in production; every server response in development & preview)
 * get the security headers here. SvelteKit adds the CSP to rendered pages itself; pre-hook
 * responses, such as trailing-slash normalization redirects, do not receive these headers.
 */
const securityHeaders: Handle = async ({ event, resolve }) =>
  withSecurityHeaders(await resolve(event));

const handle: Handle = sequence(securityHeaders, barePathStub, localizedHandle);

export { barePathStub, handle, localizedHandle, securityHeaders };
