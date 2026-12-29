import { PRODUCTION_ASSET_ORIGIN } from "#lib/asset-origin.js";

/** Self-hosted fonts on R2: Satoshi plus the per-locale families under versioned prefixes. */
const EXTERNAL_FONT_PREFIX = `${PRODUCTION_ASSET_ORIGIN}/fonts/`;

/** Item and villager sprites on R2 — both live under this one entity-ID-keyed root. */
const EXTERNAL_SPRITE_PREFIX = `${PRODUCTION_ASSET_ORIGIN}/sprites/`;

/** Per-locale @font-face stylesheets; large and locale-specific, so cached on demand, not on install. */
const LAZY_ASSET_PATTERN = /\/locale-fonts-[^/]+\.css$/u;

/** Versioned, immutable font chunks: cached alongside build assets and exempt from LRU eviction. */
const isExternalFontAsset = (url: URL): boolean => url.href.startsWith(EXTERNAL_FONT_PREFIX);

/** Entity-ID-keyed sprites on R2 (revalidated, so removable): cached in their own bounded runtime cache, never precached. */
const isExternalSpriteAsset = (url: URL): boolean => url.href.startsWith(EXTERNAL_SPRITE_PREFIX);

/**
 * Build assets that are fetched and cached on first use instead of during install: per-locale font
 * stylesheets and every locale's name chunks. A player's own locales are cached by
 * {@link cacheLocaleChunks} instead of waiting for each chunk's first request.
 */
const isLazyAsset = (pathname: string, localeChunkPaths: ReadonlySet<string>): boolean =>
  LAZY_ASSET_PATTERN.test(pathname) || localeChunkPaths.has(pathname);

export { isExternalFontAsset, isExternalSpriteAsset, isLazyAsset };
