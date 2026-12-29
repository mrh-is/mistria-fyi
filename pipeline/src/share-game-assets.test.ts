import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

import { describe, expect, it, onTestFinished } from "vitest";

import { INPUT_ROOT } from "./parse/asset-input.js";
import {
  DEFAULT_WINDOWS_DRIVE_DIR,
  defaultShareLocations,
  shareGameAssets,
} from "./share-game-assets.js";
import type { ShareOptions } from "./share-game-assets.js";
import { readSaveGameVersion } from "./share-game-assets/save-version.js";
import { writeStoredZipFixture } from "./test-helpers.js";

/** A `.sav`: raw-deflated u64 LE entry count, then u64 LE length-prefixed names & JSON payloads. */
const buildSav = (entries: Record<string, unknown>): Buffer => {
  const parts: Buffer[] = [u64(Object.keys(entries).length)];
  for (const [name, value] of Object.entries(entries)) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(JSON.stringify(value));
    parts.push(u64(nameBytes.length), nameBytes, u64(data.length), data);
  }
  return deflateSync(Buffer.concat(parts));
};

const u64 = (value: number): Buffer => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
};

const temporaryDirectory = (): string => {
  const directory = mkdtempSync(join(tmpdir(), "mistria-share-"));
  onTestFinished(() => {
    rmSync(directory, { force: true, recursive: true });
  });
  return directory;
};

const setup = (overrides: Partial<ShareOptions> = {}) => {
  const driveDir = temporaryDirectory();
  const savesDir = temporaryDirectory();
  const archivePath = writeStoredZipFixture({
    "animations/huge.png": "skip me",
    "fiddle/items.toml": "[turnip]",
    "localization/l10n.meta.toml": "",
  });
  const messages: string[] = [];
  const options: ShareOptions = {
    archivePath,
    driveDir,
    dryRun: false,
    force: false,
    log: (message) => {
      messages.push(message);
    },
    savesDir,
    version: "1.0.6",
    ...overrides,
  };
  return { driveDir, messages, options, savesDir };
};

const SAVE_1_0_4 = buildSav({
  header: {},
  info: { version: { major: 1, minor: 0, patch: 4, pre: null } },
});

describe(readSaveGameVersion, () => {
  it("reads the version that last wrote the save", () => {
    expect(readSaveGameVersion(SAVE_1_0_4, "game-1-autosave.sav")).toBe("1.0.4");
  });

  it("returns undefined without an info entry", () => {
    expect(readSaveGameVersion(buildSav({ player: {} }), "game-1-autosave.sav")).toBeUndefined();
  });

  it("treats a null version as missing", () => {
    const save = buildSav({ info: { version: null } });

    expect(readSaveGameVersion(save, "game-1-autosave.sav")).toBeUndefined();
  });

  it("names the save whose version is malformed", () => {
    const save = buildSav({ info: { version: { major: "1", minor: 0, patch: 4 } } });

    expect(() => readSaveGameVersion(save, "game-1-autosave.sav")).toThrow(
      "info.version.major in game-1-autosave.sav",
    );
  });
});

const seedNewerSharedSave = (savesDir: string, driveDir: string) => {
  const source = join(savesDir, "game-1-autosave.sav");
  const shared = join(driveDir, "v1.0.4", "save", "game-1-autosave.sav");
  const newerShared = buildSav({ info: { version: { major: 1, minor: 0, patch: 4 } }, more: 1 });
  writeFileSync(source, SAVE_1_0_4);
  mkdirSync(join(driveDir, "v1.0.4", "save"), { recursive: true });
  writeFileSync(shared, newerShared);
  utimesSync(source, new Date(2026, 0, 1), new Date(2026, 0, 1));
  return { newerShared, shared };
};

describe(shareGameAssets, () => {
  it("extracts only the shared subtrees and files autosaves by the version that wrote them", async () => {
    const { driveDir, options, savesDir } = setup();
    writeFileSync(join(savesDir, "game-1-autosave.sav"), SAVE_1_0_4);
    writeFileSync(join(savesDir, "game-1-123.sav"), SAVE_1_0_4);

    await shareGameAssets(options);

    const assets = join(driveDir, "v1.0.6", "assets");

    expect({
      animations: existsSync(join(assets, "animations")),
      fiddle: readFileSync(join(assets, "fiddle/items.toml"), "utf8"),
      localization: existsSync(join(assets, "localization/l10n.meta.toml")),
      partial: existsSync(join(driveDir, "v1.0.6", "assets.partial")),
    }).toStrictEqual({
      animations: false,
      fiddle: "[turnip]",
      localization: true,
      partial: false,
    });
    expect(readFileSync(join(driveDir, "v1.0.4", "save", "game-1-autosave.sav"))).toStrictEqual(
      SAVE_1_0_4,
    );
    expect(existsSync(join(driveDir, "v1.0.4", "save", "game-1-123.sav"))).toBe(false);
  });

  it("leaves already-shared assets alone unless forced", async () => {
    const { driveDir, messages, options } = setup();
    const assets = join(driveDir, "v1.0.6", "assets");
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, "keep.txt"), "");

    await shareGameAssets(options);

    expect(existsSync(join(assets, "keep.txt"))).toBe(true);
    expect(messages.join("\n")).toMatch(/already exists; skipping/u);

    await shareGameAssets({ ...options, force: true });

    expect(existsSync(join(assets, "keep.txt"))).toBe(false);
    expect(existsSync(join(assets, "fiddle/items.toml"))).toBe(true);
  });

  it("keeps the newer save when a different one already exists for that version", async () => {
    const { driveDir, messages, options, savesDir } = setup();
    const { shared, newerShared } = seedNewerSharedSave(savesDir, driveDir);

    await shareGameAssets(options);

    expect(readFileSync(shared)).toStrictEqual(newerShared);
    expect(messages.join("\n")).toMatch(/kept newer copy/u);
  });

  it("writes nothing on a dry run", async () => {
    const { driveDir, options, savesDir } = setup({ dryRun: true });
    writeFileSync(join(savesDir, "game-1-autosave.sav"), SAVE_1_0_4);

    await shareGameAssets(options);

    expect(existsSync(join(driveDir, "v1.0.6"))).toBe(false);
    expect(existsSync(join(driveDir, "v1.0.4"))).toBe(false);
  });

  it("fails when the shared folder is missing", async () => {
    const { options } = setup();

    await expect(
      shareGameAssets({ ...options, driveDir: join(options.driveDir, "nope") }),
    ).rejects.toThrow(/Shared folder not found/u);
  });
});

const runShare = (args: readonly string[], env: NodeJS.ProcessEnv = {}) =>
  spawnSync(
    process.execPath,
    ["--import=tsx", join(import.meta.dirname, "share-game-assets.ts"), ...args],
    { cwd: import.meta.dirname, encoding: "utf8", env: { ...process.env, ...env } },
  );
const displayArchivePath = (archivePath: string | undefined, none: "none on this platform") =>
  archivePath ?? none;

const displaySavesPath = (savesDir: string | undefined, none: "none on this platform") =>
  savesDir ?? none;

const displayDriveDestination = (archivePath: string | undefined, driveDir: string) =>
  archivePath === undefined ? "none on this platform" : driveDir;
const expectShareFlags = (result: SpawnSyncReturns<string>) => {
  for (const flag of ["--archive", "--drive", "--dry-run", "--force", "--saves", "--version"]) {
    expect(result.stdout).toContain(`  ${flag}`);
  }
};

describe("game-assets:share CLI", () => {
  it("prints its flags & default paths for --help without the game installed", () => {
    const home = temporaryDirectory();
    const result = runShare(["--", "--help"], { HOME: home, MISTRIA_DRIVE_DIR: "/shared/drive" });

    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");

    expectShareFlags(result);
    const { archivePath, savesDir } = defaultShareLocations(process.platform, process.env, home);
    const none = "none on this platform";

    expect(result.stdout).toContain(`  Archive  ${displayArchivePath(archivePath, none)}\n`);
    expect(result.stdout).toContain(`  Saves    ${displaySavesPath(savesDir, none)}\n`);
    expect(result.stdout).toContain("  Drive    /shared/drive\n");
  });

  it("shows this platform's default Drive folder, never the Windows one on Linux", () => {
    const result = runShare(["--help"], { MISTRIA_DRIVE_DIR: undefined });
    const { archivePath, driveDir } = defaultShareLocations();

    expect(result.stdout).toContain(
      `  Drive    ${displayDriveDestination(archivePath, driveDir)}\n`,
    );
  });

  it("still rejects unknown flags", () => {
    const result = runShare(["--halp"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("--halp");
  });
});

describe(defaultShareLocations, () => {
  it("shares a Mac install into pipeline/input, with its native saves", () => {
    expect(defaultShareLocations("darwin", {}, "/Users/ari")).toStrictEqual({
      archivePath:
        "/Users/ari/Library/Application Support/Steam/steamapps/common/Fields of Mistria/Fields of Mistria.app/Contents/Resources/assets.zip",
      driveDir: INPUT_ROOT,
      savesDir: "/Users/ari/Library/Application Support/FieldsOfMistria/saves",
    });
  });

  it("shares a Windows install into the Drive, with saves under LOCALAPPDATA", () => {
    expect(
      defaultShareLocations("win32", { LOCALAPPDATA: String.raw`C:\Users\ari\AppData\Local` }),
    ).toStrictEqual({
      archivePath: String.raw`C:\Program Files (x86)\Steam\steamapps\common\Fields of Mistria\assets.zip`,
      driveDir: DEFAULT_WINDOWS_DRIVE_DIR,
      savesDir: String.raw`C:\Users\ari\AppData\Local\FieldsOfMistria\saves`,
    });
  });
});
