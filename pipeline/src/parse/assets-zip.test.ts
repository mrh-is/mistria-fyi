import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import {
  DEFAULT_WINDOWS_STEAM_ASSETS_DIR,
  defaultSteamAssetsDir,
  readBundleVersion,
  readInstalledGameVersion,
} from "./assets-zip.js";

const plist = (version: string) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>20261215.192734</string>
</dict>
</plist>`;

describe("defaultSteamAssetsDir", () => {
  it("names the Windows install folder", () => {
    expect(defaultSteamAssetsDir("win32", "/Users/ari")).toBe(DEFAULT_WINDOWS_STEAM_ASSETS_DIR);
  });

  it("names the Mac app bundle's Resources folder", () => {
    expect(defaultSteamAssetsDir("darwin", "/Users/ari")).toBe(
      "/Users/ari/Library/Application Support/Steam/steamapps/common/Fields of Mistria/Fields of Mistria.app/Contents/Resources",
    );
  });

  it("has no default where the game doesn't ship", () => {
    expect(defaultSteamAssetsDir("linux", "/home/ari")).toBeUndefined();
  });
});

describe("readBundleVersion", () => {
  it("reads the short version, not the build number", () => {
    expect(readBundleVersion(plist("1.0.9"))).toBe("1.0.9");
  });

  it("rejects a version that isn't X.Y.Z", () => {
    expect(readBundleVersion(plist("1.0.9-beta"))).toBeUndefined();
  });
});

describe("readInstalledGameVersion", () => {
  it("reads a Mac install's version from the Info.plist beside Resources", () => {
    const app = mkdtempSync(join(tmpdir(), "mistria-app-"));
    onTestFinished(() => {
      rmSync(app, { force: true, recursive: true });
    });
    mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), plist("1.0.9"));
    const archive = join(app, "Contents", "Resources", "assets.zip");

    expect(readInstalledGameVersion(archive, "darwin")).toBe("1.0.9");
  });

  it("returns nothing when the Mac bundle has no Info.plist", () => {
    expect(readInstalledGameVersion("/nowhere/Resources/assets.zip", "darwin")).toBeUndefined();
  });
});
