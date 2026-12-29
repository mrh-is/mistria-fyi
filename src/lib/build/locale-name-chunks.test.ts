import type { Manifest } from "vite";
import { describe, expect, it } from "vitest";

import { assertLocaleNameChunksInlined, localeNameChunks } from "./locale-name-chunks.js";

describe("localeNameChunks", () => {
  it("groups emitted name chunks by the locale of their source module", () => {
    const manifest: Manifest = {
      ".svelte-kit/generated/client-optimized/app.js": { file: "_app/immutable/entry/app.A.js" },
      "src/lib/data/locales/en/items.json": { file: "_app/immutable/chunks/Zz9.js" },
      "src/lib/data/locales/en/pets/skins.json": { file: "_app/immutable/chunks/Aa1.js" },
      "src/lib/data/locales/zh-Hans/items.json": { file: "_app/immutable/chunks/Mm5.js" },
      "src/lib/i18n/catalogs/.wuchale/about.0.zh-Hant.compiled.js": {
        file: "_app/immutable/chunks/Ui8.js",
      },
    };

    expect(localeNameChunks(manifest)).toStrictEqual({
      en: ["/_app/immutable/chunks/Aa1.js", "/_app/immutable/chunks/Zz9.js"],
      "zh-Hans": ["/_app/immutable/chunks/Mm5.js"],
      "zh-Hant": ["/_app/immutable/chunks/Ui8.js"],
    });
  });

  it("throws when no locale name chunks are present, rather than precaching every locale", () => {
    expect(() => localeNameChunks({})).toThrow(/no locale name chunks/u);
  });

  it("ignores modules outside the locale name tree", () => {
    const manifest: Manifest = {
      "src/lib/data/locales.json": { file: "_app/immutable/chunks/L.js" },
      "src/lib/data/tracker-data.json": { file: "_app/immutable/chunks/T.js" },
    };

    expect(() => localeNameChunks(manifest)).toThrow(/no locale name chunks/u);
  });
});

describe("assertLocaleNameChunksInlined", () => {
  it("throws when the service worker never received the map", () => {
    expect(() => {
      assertLocaleNameChunksInlined(false);
    }).toThrow(/INLINED_LOCALE_NAME_CHUNKS/u);
    expect(() => {
      assertLocaleNameChunksInlined(true);
    }).not.toThrow();
  });
});
