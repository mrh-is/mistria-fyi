import { IMMUTABLE_DIRECTORY, VERSION_METADATA_PATH } from "#lib/pwa/config.js";
import type { LocaleCode } from "#lib/types/locale.js";

import { isExternalFontAsset, isExternalSpriteAsset } from "./service-worker-cache/asset-kinds.js";

const isEligibleForRuntimeCaching = (url: URL, origin: string): boolean =>
  (url.origin === origin && !url.pathname.startsWith("/api/")) || isExternalFontAsset(url);

type FetchStrategy = "asset" | "runtime" | "sprite";

interface FetchScope {
  readonly immutablePrefix?: string;
  readonly origin: string;
  readonly versionPath?: string;
}

/**
 * Which cache answers a request, or `undefined` when the worker should leave it to the browser.
 * Answering a request only to forward it gains nothing, and the worker would own every failure:
 * Safari reports each as a `respondWith` error, even for analytics beacons & extension fetches (#740).
 */
const fetchStrategy = (
  request: Pick<Request, "method" | "url">,
  assetPaths: ReadonlySet<string>,
  {
    origin,
    versionPath = `/${VERSION_METADATA_PATH}`,
    immutablePrefix = `/${IMMUTABLE_DIRECTORY}/`,
  }: FetchScope,
): FetchStrategy | undefined => {
  const url = new URL(request.url);
  const isSameOrigin = url.origin === origin;
  // Version checks must reach the network, including when an older cache holds this path.
  if (request.method !== "GET" || (isSameOrigin && url.pathname === versionPath)) {
    return undefined;
  }
  // An immutable path may be another version's build asset: a page still running that version
  // imports it after this one took over, and the server no longer has it. Content-addressed, so any
  // cache's copy is right.
  if (assetPaths.has(url.pathname) || (isSameOrigin && url.pathname.startsWith(immutablePrefix))) {
    return "asset";
  }
  if (isExternalSpriteAsset(url)) {
    return "sprite";
  }
  return isEligibleForRuntimeCaching(url, origin) ? "runtime" : undefined;
};

/**
 * `locale`'s `@font-face` stylesheet among the build's assets, if it has one; base Latin locales
 * have none. Vite names it after its source plus a content hash: `locale-fonts-zh-Hans.<hash>.css`.
 * The dot after the locale keeps one locale's name from matching another's.
 */
const localeFontStylesheetAsset = (
  assetPaths: Iterable<string>,
  locale: LocaleCode,
): string | undefined => {
  const prefix = `locale-fonts-${locale}.`;
  return [...assetPaths].find((path) => {
    const file = path.slice(path.lastIndexOf("/") + 1);
    return file.startsWith(prefix) && file.endsWith(".css");
  });
};

export { fetchStrategy, isEligibleForRuntimeCaching, localeFontStylesheetAsset };
export type { FetchStrategy };
