import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { buildSpriteManifest, missingFixtureSizes, spriteKeys } from "./sprite-manifest.js";

const FIXTURE_DIR = fileURLToPath(new URL("../../tests/browser/fixtures/", import.meta.url));
const directories: string[] = [];

const stagedSprites = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), "sprite-manifest-"));
  directories.push(root);
  for (const kind of ["items", "villagers"]) {
    mkdirSync(join(root, kind));
  }
  for (const [key, size] of Object.entries(files)) {
    copyFileSync(join(FIXTURE_DIR, `${size}.webp`), join(root, `${key}.webp`));
  }
  return root;
};

describe("sprite manifest", () => {
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("lists every item & villager as a sorted sprite key", () => {
    expect(spriteKeys({ items: { acorn: {}, beet: {} }, villagers: { celine: {} } })).toStrictEqual(
      ["items/acorn", "items/beet", "villagers/celine"],
    );
  });

  it("records native dimensions & a null for each unstaged sprite", async () => {
    const root = stagedSprites({ "items/acorn": "18x18", "villagers/adeline": "24x20" });

    await expect(
      buildSpriteManifest(root, ["items/acorn", "items/mob_coin", "villagers/adeline"]),
    ).resolves.toStrictEqual({
      "items/acorn": "18x18",
      "items/mob_coin": null,
      "villagers/adeline": "24x20",
    });
  });

  it("adds the other kinds' keys once, sorted with the rest", () => {
    expect(
      spriteKeys({ items: { acorn: {} }, villagers: {} }, [
        "cosmetics/hat",
        "items/acorn",
        "animal-variants/cow/gold",
      ]),
    ).toStrictEqual(["animal-variants/cow/gold", "cosmetics/hat", "items/acorn"]);
  });

  it("refuses a sprite tree missing a kind its keys name", async () => {
    const root = stagedSprites({ "items/acorn": "18x18", "villagers/adeline": "24x20" });

    await expect(buildSpriteManifest(root, ["items/acorn", "cosmetics/hat"])).rejects.toThrow(
      "No staged cosmetics sprites",
    );
  });

  it("refuses a sprite tree missing a kind", async () => {
    const root = stagedSprites({ "villagers/adeline": "24x20" });

    await expect(buildSpriteManifest(root, ["villagers/adeline"])).rejects.toThrow(
      "No staged items sprites",
    );
  });

  it("names sizes the browser fixture can't serve", () => {
    expect(
      missingFixtureSizes(
        { acorn: "18x18", beet: "32x32", carrot: null, daikon: "32x32" },
        FIXTURE_DIR,
      ),
    ).toStrictEqual(["32x32"]);
  });
});
