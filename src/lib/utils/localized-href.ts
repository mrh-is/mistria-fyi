import { resolve } from "$app/paths";
import type { Path, ResolvedPathname } from "$app/types";

import { localizePath } from "#lib/i18n/locale-path.js";
import { getLocale } from "#lib/i18n/locale-runtime.js";
import type { LocaleCode } from "#lib/types/locale.js";

/**
 * `resolve()`s a known route path (accounting for a deployed base path) and localizes it for the
 * current locale. The single place this composition happens — every internal `<a href>` calls
 * this instead of `resolve()` alone.
 *
 * The result is exactly as base-path-resolved as `resolve()`'s own return value — localizing on
 * top only adds a locale segment SvelteKit's own route types don't know about, since that segment
 * is stripped by the `reroute` hook before routing sees it. The `ResolvedPathname` return type
 * reflects that guarantee, which is what lets `eslint-plugin-svelte`'s `no-navigation-without-
 * resolve` rule recognize a call to this function as equivalent to a bare `resolve()` call, with
 * no per-call-site suppression needed.
 */
export const localizedHref = (
  path: Path,
  options?: Readonly<{ locale: LocaleCode }>,
): ResolvedPathname => {
  // SvelteKit emits `./route` or `../route` during SSR. Locale URLs are origin-relative.
  const resolved = new URL(resolve(path), "https://mistria.invalid");
  const localized = localizePath(resolved.pathname, options?.locale ?? getLocale());
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- localizing only adds the locale segment that `reroute` strips again
  return `${localized}${resolved.search}${resolved.hash}` as ResolvedPathname;
};
