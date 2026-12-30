import { describe, expect, it } from "vitest";

import type { AssetAtlas } from "./inventory.js";
import { renderAtlas } from "./render.js";

const atlas: AssetAtlas = {
  fiddle: [
    {
      claims: [
        { module: "extract/gifts.ts", reference: "npcs.holt.loved_gifts", via: "path" },
        { module: "extract/villagers.ts", reference: "npcs", via: "ancestor" },
      ],
      keys: {
        age: "string",
        birthday: "string",
        color: "string",
        home: "string",
        name: "{first: string}",
      },
      rootPath: "npcs.holt",
      sourceFile: "npcs/holt.toml",
    },
  ],
  folders: [{ extensions: { ".toml": 1 }, files: ["fiddle/npcs/holt.toml"], name: "fiddle" }],
  version: "9.9.9",
};

describe(renderAtlas, () => {
  it("renders folders, claims by kind, & grouped keys", () => {
    const markdown = renderAtlas(atlas);

    for (const fragment of [
      "# Asset atlas: v9.9.9",
      "| `fiddle` | 1 | .toml 1 |",
      "1 roots, 1 claimed by the pipeline (1 named directly).",
      "| `npcs.holt` | `npcs/holt.toml` | 5 | `extract/gifts.ts` | `extract/villagers.ts` |",
      "Claimed by: `extract/gifts.ts` (path `npcs.holt.loved_gifts`), `extract/villagers.ts` (ancestor `npcs`)",
      "- 4 keys (`age`, `birthday`, `color`, …): `string`",
      "- `name`: `{first: string}`",
    ]) {
      expect(markdown).toContain(fragment);
    }
  });
});
