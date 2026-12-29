import type { Config } from "@sveltejs/kit/vite";

import type { Mutable } from "#lib/utils/mutable.js";

import { PRODUCTION_ASSET_ORIGIN } from "../asset-origin.js";
import type { DeepReadonly } from "../utils/deep-readonly.js";
import { APP_HTML_SCRIPT_HASHES } from "./inline-scripts.js";
import type { CspScriptHash } from "./inline-scripts.js";

// oxlint-disable-next-line typescript/no-empty-interface -- lint allows this type by name, which a type alias of `DeepReadonly` would lose
interface CspDirectives extends DeepReadonly<
  NonNullable<NonNullable<Config["csp"]>["directives"]>
> {}
type CspSource = NonNullable<CspDirectives["img-src"]>[number];

/**
 * The origin of a validated base URL, as a CSP host source.
 */
const originSource = (base: string): CspSource =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an origin is a valid host source; SvelteKit's template-literal type can't follow a runtime value
  new URL(base).origin as CspSource;

/**
 * The one Content-Security-Policy source. `vite.config.ts` hands it to the `sveltekit()` plugin,
 * which emits it (plus a per-response script nonce) on rendered pages, and renders it into the
 * generated `_headers` file that covers static files.
 *
 * `spriteAssetBase` is the build's resolved sprite base URL (see `resolveSpriteAssetBase`); fonts
 * always come from the production bucket. `connect-src` lists both origins because the service
 * worker fetches fonts & sprites with `fetch()`, which `font-src` & `img-src` don't cover.
 *
 * `scriptHashes` allows inline scripts by hash: `app.html`'s bootstraps everywhere, plus a
 * prerendered page's own SvelteKit start script in that page's `_headers` rule. SvelteKit adds a
 * nonce or hash for its start script itself; it never hashes the template's scripts.
 */
const cspDirectives = (
  spriteAssetBase: string = PRODUCTION_ASSET_ORIGIN,
  scriptHashes: readonly CspScriptHash[] = APP_HTML_SCRIPT_HASHES,
): Mutable<CspDirectives> => {
  const spriteOrigin = originSource(spriteAssetBase);
  return {
    "base-uri": ["self"],
    "connect-src": [
      ...new Set<CspSource>([
        "self",
        "https://challenges.cloudflare.com",
        PRODUCTION_ASSET_ORIGIN,
        "https://relay.mistria.fyi",
        "wss://relay.mistria.fyi",
        spriteOrigin,
      ]),
    ],
    "default-src": ["none"],
    "font-src": ["self", PRODUCTION_ASSET_ORIGIN],
    "form-action": ["self"],
    "frame-ancestors": ["none"],
    "frame-src": ["https://challenges.cloudflare.com"],
    "img-src": ["self", "data:", "blob:", spriteOrigin],
    "manifest-src": ["self"],
    "object-src": ["none"],
    "script-src": [
      ...new Set<CspSource>(["self", ...scriptHashes, "https://challenges.cloudflare.com"]),
    ],
    "style-src": ["self", "unsafe-inline"],
    "worker-src": ["self", "blob:"],
  };
};

/** The production policy, with sprites on the production bucket & `app.html`'s script hashes. */
const CSP_DIRECTIVES = cspDirectives();

export { CSP_DIRECTIVES, cspDirectives };
export type { CspDirectives };
