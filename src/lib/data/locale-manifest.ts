import type { LocaleManifest } from "../types/locale.js";
import manifest from "./locales.json" with { type: "json" };

/** The game's locales. The relative imports let `vite.config.ts` load this module too. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the pipeline writes the file from LocaleManifestEntry values
export const localeManifest = manifest as LocaleManifest;
