import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { EntitySpriteCandidates } from "../extract/entity-sprites.js";
import { writeStoredZipFixture } from "../test-helpers.js";
import { extractEntitySprites } from "./entity-art.js";
import { publishSprites } from "./sprite-staging.js";
import { extractSprites, extractVillagerSprites } from "./sprites.js";

const temporaryDirectories: string[] = [];

const tearDown = () => {
  vi.restoreAllMocks();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
};

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "mistria-fyi-sprites-"));
  temporaryDirectories.push(dir);
  return dir;
};

// Minimal valid 1x1 RGBA PNG (sharp needs a real PNG to convert)
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64",
);

const seedConflictingTurnipSprites = (assetsDir: string): void => {
  const preferredDir = join(assetsDir, "animations", "Item Icons", "Crops");
  const fallbackDir = join(assetsDir, "animations", "Placeables");
  mkdirSync(preferredDir, { recursive: true });
  mkdirSync(fallbackDir, { recursive: true });
  writeFileSync(join(preferredDir, "spr_ui_item_turnip.png"), TINY_PNG);
  const nestedDir = join(preferredDir, "spr_ui_item_turnip");
  mkdirSync(nestedDir);
  writeFileSync(join(nestedDir, "spr_ui_item_turnip.png"), "not a PNG");
  // The fallback is deliberately invalid: selecting it must fail conversion.
  writeFileSync(join(fallbackDir, "spr_ui_item_turnip.png"), "not a PNG");
};

const seedPng = (directory: string, filename: string): void => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, filename), TINY_PNG);
};

const expectPublishedWebp = (
  webpPath: string,
  staged: Parameters<typeof publishSprites>[0],
): void => {
  publishSprites(staged);

  expect(existsSync(webpPath)).toBe(true);

  const webpData = readFileSync(webpPath);

  expect(webpData.subarray(0, 4).toString("ascii")).toBe("RIFF");
};

describe("extractSprites: source discovery & conversion", () => {
  afterEach(tearDown);

  it("matches disk priority when duplicate zip filenames arrive in either order", async () => {
    const assetsDir = makeTempDir();
    seedConflictingTurnipSprites(assetsDir);
    const disk = await extractSprites(
      assetsDir,
      { turnip: "spr_ui_item_turnip" },
      { outputDir: makeTempDir() },
    );
    const entries: [string, Buffer | string][] = [
      ["animations/Placeables/spr_ui_item_turnip.png", "not a PNG"],
      ["animations/Item Icons/Crops/spr_ui_item_turnip/spr_ui_item_turnip.png", "not a PNG"],
      ["animations/Item Icons/Crops/spr_ui_item_turnip.png", TINY_PNG],
    ];
    await Promise.all(
      [entries, entries.toReversed()].map(async (files) => {
        const zip = writeStoredZipFixture(Object.fromEntries(files));
        const result = await extractSprites(
          assetsDir,
          { turnip: "spr_ui_item_turnip" },
          { outputDir: makeTempDir(), zipPath: zip },
        );

        expect(result.staged[0]?.data).toStrictEqual(disk.staged[0]?.data);
      }),
    );
  });

  it("extracts sprites as webp keyed by item ID under items/", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(join(assetsDir, "animations", "Item Icons", "Crops"), "spr_ui_item_turnip.png");

    const result = await extractSprites(assetsDir, { turnip: "spr_ui_item_turnip" }, { outputDir });

    expect({
      extracted: result.extracted,
      missing: result.missing,
      source: result.source,
      total: result.total,
    }).toStrictEqual({ extracted: 1, missing: [], source: "filesystem", total: 1 });

    const webpPath = join(outputDir, "items", "turnip.webp");

    expect(existsSync(webpPath)).toBe(false);

    expectPublishedWebp(webpPath, result.staged);
  });

  it("stages one output file per item sharing a sprite, converting the source once", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(
      join(assetsDir, "animations", "Item Icons", "Special"),
      "spr_ui_item_aldarian_artifact.png",
    );

    const result = await extractSprites(
      assetsDir,
      { artifact_a: "spr_ui_item_aldarian_artifact", artifact_b: "spr_ui_item_aldarian_artifact" },
      { outputDir },
    );

    expect({
      extracted: result.extracted,
      staged: result.staged.length,
      total: result.total,
    }).toStrictEqual({ extracted: 2, staged: 2, total: 2 });

    publishSprites(result.staged);

    expect(existsSync(join(outputDir, "items", "artifact_a.webp"))).toBe(true);
    expect(existsSync(join(outputDir, "items", "artifact_b.webp"))).toBe(true);
  });

  it("finds sprites in fallback directories (Placeables, Player)", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    const placeablesDir = join(assetsDir, "animations", "Placeables", "Furniture");
    mkdirSync(placeablesDir, { recursive: true });
    writeFileSync(join(placeablesDir, "spr_ui_item_furniture_arch.png"), TINY_PNG);

    const result = await extractSprites(
      assetsDir,
      { arch: "spr_ui_item_furniture_arch" },
      { outputDir },
    );

    expect(result.extracted).toBe(1);
    expect(result.missing).toStrictEqual([]);
  });
});

const seedStaleTurnipSprite = () => {
  const assetsDir = makeTempDir();
  const outputDir = makeTempDir();
  const iconsDir = join(assetsDir, "animations", "Item Icons", "Crops");
  seedPng(iconsDir, "spr_ui_item_turnip.png");
  mkdirSync(join(outputDir, "items"), { recursive: true });
  const path = join(outputDir, "items", "turnip.webp");
  writeFileSync(path, "stale sprite");
  return { assetsDir, outputDir, path };
};

describe("extractSprites: missing & stale sprites", () => {
  afterEach(tearDown);

  it("reports missing sprites", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(join(assetsDir, "animations", "Item Icons", "Crops"), "spr_ui_item_turnip.png");

    const result = await extractSprites(
      assetsDir,
      { ghost: "spr_ui_item_ghost", turnip: "spr_ui_item_turnip" },
      { outputDir },
    );

    expect({
      extracted: result.extracted,
      missing: result.missing,
      total: result.total,
    }).toStrictEqual({ extracted: 1, missing: ["spr_ui_item_ghost"], total: 2 });

    // Conversions are staged in memory, not written — the caller must not publish on failure.
    expect(existsSync(join(outputDir, "items", "turnip.webp"))).toBe(false);
    expect(result.staged).toHaveLength(1);
  });

  it("refreshes stale output and leaves it untouched until publishing", async () => {
    const { assetsDir, outputDir, path } = seedStaleTurnipSprite();
    const result = await extractSprites(assetsDir, { turnip: "spr_ui_item_turnip" }, { outputDir });

    expect({ extracted: result.extracted, skipped: result.skipped }).toStrictEqual({
      extracted: 1,
      skipped: 0,
    });
    expect(readFileSync(path, "utf8")).toBe("stale sprite");

    publishSprites(result.staged);

    expect(readFileSync(path)).toStrictEqual(result.staged[0]?.data);

    const repeated = await extractSprites(
      assetsDir,
      { turnip: "spr_ui_item_turnip" },
      { outputDir },
    );

    expect({ skipped: repeated.skipped, staged: repeated.staged }).toStrictEqual({
      skipped: 1,
      staged: [],
    });
  });

  it("skips sprites that already exist as webp", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(join(assetsDir, "animations", "Item Icons", "Crops"), "spr_ui_item_turnip.png");

    const items = { turnip: "spr_ui_item_turnip" };

    const first = await extractSprites(assetsDir, items, { outputDir });

    expect({ extracted: first.extracted, skipped: first.skipped }).toStrictEqual({
      extracted: 1,
      skipped: 0,
    });

    publishSprites(first.staged);

    const second = await extractSprites(assetsDir, items, { outputDir });

    expect({ extracted: second.extracted, skipped: second.skipped }).toStrictEqual({
      extracted: 0,
      skipped: 1,
    });
  });
});

describe("extractSprites: source exclusions", () => {
  afterEach(tearDown);

  it("skips outline PNGs and non-item-icon PNGs", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    const iconsDir = join(assetsDir, "animations", "Item Icons", "Crops");
    seedPng(iconsDir, "spr_ui_item_turnip.png");
    writeFileSync(join(iconsDir, "spr_ui_item_turnip_outline.png"), TINY_PNG);
    writeFileSync(join(iconsDir, "some_other_sprite.png"), TINY_PNG);

    const result = await extractSprites(assetsDir, { turnip: "spr_ui_item_turnip" }, { outputDir });

    expect({ extracted: result.extracted, total: result.total }).toStrictEqual({
      extracted: 1,
      total: 1,
    });
  });

  it("throws when no sprite source is available", async () => {
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    await expect(
      extractSprites(assetsDir, { turnip: "spr_ui_item_turnip" }, { outputDir }),
    ).rejects.toThrow("No sprite PNGs found in any search directory");
  });

  it("excludes overridden sprites from extraction", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(join(assetsDir, "animations", "Item Icons", "Crops"), "spr_ui_item_turnip.png");

    const result = await extractSprites(
      assetsDir,
      { coin: "spr_mob_coin", turnip: "spr_ui_item_turnip" },
      { outputDir },
    );

    expect({
      extracted: result.extracted,
      missing: result.missing,
      overridden: result.overridden,
      total: result.total,
    }).toStrictEqual({ extracted: 1, missing: [], overridden: 1, total: 1 });
  });
});

describe(extractVillagerSprites, () => {
  afterEach(tearDown);

  it("extracts sprites as webp keyed by villager ID under villagers/", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(
      join(assetsDir, "animations", "UI NEW", "Generic", "Icons", "NPC"),
      "spr_ui_generic_icon_npc_adeline.png",
    );

    const result = await extractVillagerSprites(
      assetsDir,
      { adeline: "spr_ui_generic_icon_npc_adeline" },
      { outputDir },
    );

    expect({
      extracted: result.extracted,
      missing: result.missing,
      source: result.source,
      total: result.total,
    }).toStrictEqual({ extracted: 1, missing: [], source: "filesystem", total: 1 });

    const webpPath = join(outputDir, "villagers", "adeline.webp");

    expect(existsSync(webpPath)).toBe(false);

    expectPublishedWebp(webpPath, result.staged);
  });

  it("reports missing villager sprites", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(
      join(assetsDir, "animations", "UI NEW", "Generic", "Icons", "NPC"),
      "spr_ui_generic_icon_npc_adeline.png",
    );

    const result = await extractVillagerSprites(
      assetsDir,
      { adeline: "spr_ui_generic_icon_npc_adeline", ghost: "spr_ui_generic_icon_npc_ghost" },
      { outputDir },
    );

    expect(result.extracted).toBe(1);
    expect(result.missing).toStrictEqual(["spr_ui_generic_icon_npc_ghost"]);
    expect(result.total).toBe(2);
  });

  it("skips outline PNGs in the NPC icon directory", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    seedPng(
      join(assetsDir, "animations", "UI NEW", "Generic", "Icons", "NPC"),
      "spr_ui_generic_icon_npc_adeline.png",
    );
    const outlineDir = join(assetsDir, "animations", "UI NEW", "Generic", "Icons", "NPC");
    writeFileSync(join(outlineDir, "spr_ui_generic_icon_npc_adeline_outline.png"), TINY_PNG);

    const result = await extractVillagerSprites(
      assetsDir,
      { adeline: "spr_ui_generic_icon_npc_adeline" },
      { outputDir },
    );

    expect({ extracted: result.extracted, total: result.total }).toStrictEqual({
      extracted: 1,
      total: 1,
    });
  });

  it("does not extract villager sprites from the item icon search directories", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = makeTempDir();
    const outputDir = join(makeTempDir(), "sprites");

    const iconsDir = join(assetsDir, "animations", "Item Icons", "Crops");
    mkdirSync(iconsDir, { recursive: true });
    writeFileSync(join(iconsDir, "spr_ui_generic_icon_npc_adeline.png"), TINY_PNG);

    await expect(
      extractVillagerSprites(
        assetsDir,
        { adeline: "spr_ui_generic_icon_npc_adeline" },
        { outputDir },
      ),
    ).rejects.toThrow("No sprite PNGs found in any search directory");
  });
});

const candidates = (overrides: Partial<EntitySpriteCandidates> = {}): EntitySpriteCandidates => ({
  "animal-cosmetics": {},
  "animal-variants": {},
  cosmetics: {},
  "mount-appearances": {},
  "mount-perks": {},
  "pet-cosmetics": {},
  "pet-skins": {},
  spells: {},
  ...overrides,
});

const assetsWith = (files: Record<string, Buffer>): string => {
  const assetsDir = makeTempDir();
  for (const [path, data] of Object.entries(files)) {
    const full = join(assetsDir, "animations", path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, data);
  }
  return assetsDir;
};

describe(extractEntitySprites, () => {
  afterEach(tearDown);

  it("stages each entity's first available candidate under its kind, nesting slashed IDs", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = assetsWith({
      "Item Icons/Animals/spr_ui_item_alpaca_cosmetic_bowtie.png": TINY_PNG,
      "Item Icons/Wearable/spr_ui_item_wearable_hair_afro_merged.png": TINY_PNG,
      "UI NEW/Skills/spr_ui_skills_mount_icon_horsepower.png": TINY_PNG,
    });
    const outputDir = makeTempDir();
    const result = await extractEntitySprites(
      assetsDir,
      {
        candidates: candidates({
          "animal-cosmetics": { "alpaca/bowtie": ["spr_ui_item_alpaca_cosmetic_bowtie"] },
          cosmetics: {
            hair_afro: ["spr_ui_item_wearable_hair_afro", "spr_ui_item_wearable_hair_afro_merged"],
          },
          "mount-perks": { horsepower: ["spr_ui_skills_mount_icon_horsepower"] },
        }),
        noArt: {},
      },
      { outputDir },
    );

    expect(result.missing).toStrictEqual([]);
    expect(result.staleNoArt).toStrictEqual([]);
    expect(result.staged.map(({ outPath }) => outPath).toSorted()).toStrictEqual(
      [
        join(outputDir, "animal-cosmetics", "alpaca/bowtie.webp"),
        join(outputDir, "cosmetics", "hair_afro.webp"),
        join(outputDir, "mount-perks", "horsepower.webp"),
      ].toSorted(),
    );
  });

  it("reports art missing unless the no-art list names it, & stale no-art entries", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const assetsDir = assetsWith({
      "UI NEW/Ranching/spr_ui_icon_animal_cow_gold_female.png": TINY_PNG,
    });
    const result = await extractEntitySprites(
      assetsDir,
      {
        candidates: candidates({
          "animal-variants": {
            "cow/gold": ["spr_ui_icon_animal_cow_gold_female"],
            "cow/pink": [],
            "cow/white": [],
          },
          spells: { growth: ["spr_ui_journal_magic_growth_spell_icon_main"] },
        }),
        noArt: {
          "animal-variants": {
            "cow/gold": "recolored",
            "cow/pink": "recolored",
            "cow/plaid": "recolored",
          },
        },
      },
      { outputDir: makeTempDir() },
    );

    expect(result.missing).toStrictEqual([
      "animal-variants/cow/white (no art named)",
      "spells/growth (spr_ui_journal_magic_growth_spell_icon_main)",
    ]);
    expect(result.staleNoArt).toStrictEqual([
      "animal-variants/cow/plaid (no such entity)",
      "animal-variants/cow/gold (has spr_ui_icon_animal_cow_gold_female)",
    ]);
    expect(result.staged).toStrictEqual([]);
  });

  it("reads the same icons from assets.zip, preferring item icons over menu art", async () => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    const zip = writeStoredZipFixture({
      "animations/Item Icons/Pet Unlock/spr_ui_item_pet_unlock_sapling.png": TINY_PNG,
      "animations/Player/spr_ui_item_pet_cosmetic_halo.png": TINY_PNG,
      "animations/UI NEW/Pets/spr_ui_item_pet_unlock_sapling.png": "not a PNG",
    });
    const result = await extractEntitySprites(
      makeTempDir(),
      {
        candidates: candidates({
          "pet-cosmetics": { halo: ["spr_ui_item_pet_cosmetic_halo"] },
          "pet-skins": { sapling: ["spr_ui_item_pet_unlock_sapling"] },
        }),
        noArt: {},
      },
      { outputDir: makeTempDir(), zipPath: zip },
    );

    expect(result.source).toBe("zip");
    // Outside the search directories, so not found.
    expect(result.missing).toStrictEqual(["pet-cosmetics/halo (spr_ui_item_pet_cosmetic_halo)"]);
    expect(result.staged).toHaveLength(1);
  });
});
