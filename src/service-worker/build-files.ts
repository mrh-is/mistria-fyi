import { assets, immutable, prerendered } from "$app/manifest";

import { IMMUTABLE_DIRECTORY, VERSION_METADATA_PATH } from "#lib/pwa/config.js";
import { isLazyAsset } from "#lib/pwa/service-worker-cache/asset-kinds.js";
import type { LocaleNameChunks } from "#lib/pwa/service-worker-cache/locales.js";
import { offlinePagePaths } from "#lib/pwa/service-worker-cache/pages.js";
import { LOCALE_CODES } from "#lib/types/locale.js";

import { sw } from "./scope.js";

/** Inlined by `localeNameChunksPlugin` (src/lib/build/locale-name-chunks.ts); absent in dev. */
declare const INLINED_LOCALE_NAME_CHUNKS: LocaleNameChunks | undefined;

// Manifest paths are relative to the base path, which is the registration scope's pathname.
const ASSETS = [...immutable, ...assets].map(
  ({ path }) => new URL(path, sw.registration.scope).pathname,
);

const ASSET_PATHS = new Set(ASSETS);

const VERSION_PATH = new URL(VERSION_METADATA_PATH, sw.registration.scope).pathname;

const IMMUTABLE_PREFIX = new URL(`${IMMUTABLE_DIRECTORY}/`, sw.registration.scope).pathname;

const LOCALE_NAME_CHUNKS: LocaleNameChunks =
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- Only builds define this identifier; reading it bare throws a ReferenceError in dev.
  typeof INLINED_LOCALE_NAME_CHUNKS === "undefined" ? {} : INLINED_LOCALE_NAME_CHUNKS;

const LOCALE_NAME_CHUNK_PATHS: ReadonlySet<string> = new Set(
  Object.values(LOCALE_NAME_CHUNKS).flat(),
);

const PRECACHED_ASSETS = ASSETS.filter((path) => !isLazyAsset(path, LOCALE_NAME_CHUNK_PATHS));

// Served at their extensionless paths (`/en`); `/en.html` gets a redirect.
const PRERENDERED_PATHS: ReadonlySet<string> = new Set(
  prerendered.map(({ path }) => new URL(path, sw.registration.scope).pathname),
);

/** Every locale's offline pages, which runtime-cache eviction leaves alone. */
const PAGE_PATHS: ReadonlySet<string> = new Set(offlinePagePaths(LOCALE_CODES, PRERENDERED_PATHS));

export {
  ASSET_PATHS,
  ASSETS,
  IMMUTABLE_PREFIX,
  LOCALE_NAME_CHUNK_PATHS,
  LOCALE_NAME_CHUNKS,
  PAGE_PATHS,
  PRECACHED_ASSETS,
  PRERENDERED_PATHS,
  VERSION_PATH,
};
