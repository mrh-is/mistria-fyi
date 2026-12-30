import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";

import { onTestFinished, vi } from "vitest";
import type { Mock } from "vitest";

import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import type { GameLanguageCode } from "./localize/locale-codes.js";
import { createLocalizer } from "./localize/localize.js";
import type { LocalizeFieldInput, Localizer, TranslationDirectory } from "./localize/localize.js";
import { defaultAssetsDir } from "./parse/asset-input.js";
import { attachProvenance } from "./parse/parse-fiddle.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";

type TranslationTable = Readonly<Record<string, string>>;

/** A {@link Localizer} whose method records its calls. */
interface StubLocalizer extends Localizer {
  readonly localizeField: Mock<Localizer["localizeField"]>;
}

const temporaryAssetsDirectories: string[] = [];

const writeStoredZipFileFields = (
  header: Buffer,
  start: number,
  {
    crc,
    dataLength,
    nameLength,
  }: Readonly<{ crc: number; dataLength: number; nameLength: number }>,
): void => {
  // General purpose flag
  header.writeUInt16LE(0, start);
  // Compression method: stored
  header.writeUInt16LE(0, start + 2);
  // Mod time
  header.writeUInt16LE(0, start + 4);
  // Mod date
  header.writeUInt16LE(0x21, start + 6);
  header.writeUInt32LE(crc, start + 8);
  // Compressed size
  header.writeUInt32LE(dataLength, start + 12);
  // Uncompressed size
  header.writeUInt32LE(dataLength, start + 16);
  header.writeUInt16LE(nameLength, start + 20);
};

const storedZipLocalHeader = ({
  nameLength,
  dataLength,
  crc,
}: Readonly<{
  crc: number;
  dataLength: number;
  nameLength: number;
}>): Buffer => {
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04_03_4b_50, 0);
  // Version needed
  localHeader.writeUInt16LE(20, 4);
  writeStoredZipFileFields(localHeader, 6, { crc, dataLength, nameLength });
  // Extra field length
  localHeader.writeUInt16LE(0, 28);
  return localHeader;
};

const writeCentralDirectoryLocation = (centralHeader: Buffer, offset: number): void => {
  // Extra field length
  centralHeader.writeUInt16LE(0, 30);
  // Comment length
  centralHeader.writeUInt16LE(0, 32);
  // Disk number start
  centralHeader.writeUInt16LE(0, 34);
  // Internal attributes
  centralHeader.writeUInt16LE(0, 36);
  // External attributes
  centralHeader.writeUInt32LE(0, 38);
  // Relative offset of local header
  centralHeader.writeUInt32LE(offset, 42);
};

const storedZipCentralHeader = ({
  nameLength,
  dataLength,
  crc,
  offset,
}: Readonly<{
  crc: number;
  dataLength: number;
  nameLength: number;
  offset: number;
}>): Buffer => {
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02_01_4b_50, 0);
  // Version made by
  centralHeader.writeUInt16LE(20, 4);
  // Version needed
  centralHeader.writeUInt16LE(20, 6);
  writeStoredZipFileFields(centralHeader, 8, { crc, dataLength, nameLength });
  writeCentralDirectoryLocation(centralHeader, offset);
  return centralHeader;
};

const storedZipDirectoryEnd = (
  count: number,
  localLength: number,
  centralLength: number,
): Buffer => {
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06_05_4b_50, 0);
  // Disk number
  eocd.writeUInt16LE(0, 4);
  // Disk where central directory starts
  eocd.writeUInt16LE(0, 6);
  // Records on this disk
  eocd.writeUInt16LE(count, 8);
  // Total records
  eocd.writeUInt16LE(count, 10);
  // Size of central directory
  eocd.writeUInt32LE(centralLength, 12);
  // Offset of central directory
  eocd.writeUInt32LE(localLength, 16);
  // Comment length
  eocd.writeUInt16LE(0, 20);
  return eocd;
};

const appendStoredZipEntry = (
  [name, content]: readonly [string, Buffer | string],
  offset: number,
  {
    centralParts,
    localParts,
  }: Readonly<{ centralParts: Mutable<Buffer[]>; localParts: Mutable<Buffer[]> }>,
): number => {
  const nameBuf = Buffer.from(name, "utf8");
  const dataBuf = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  const crc = crc32(dataBuf);

  const localHeader = storedZipLocalHeader({
    crc,
    dataLength: dataBuf.length,
    nameLength: nameBuf.length,
  });
  localParts.push(localHeader, nameBuf, dataBuf);

  const centralHeader = storedZipCentralHeader({
    crc,
    dataLength: dataBuf.length,
    nameLength: nameBuf.length,
    offset,
  });
  centralParts.push(centralHeader, nameBuf);
  return localHeader.length + nameBuf.length + dataBuf.length;
};

const storedZipEntryParts = (files: Readonly<Record<string, Buffer | string>>) => {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    offset += appendStoredZipEntry([name, content], offset, { centralParts, localParts });
  }
  return { centralParts, localParts };
};

/**
 * Builds a minimal, uncompressed ("stored") ZIP archive in memory, for tests that exercise
 * zip-reading code (e.g. {@link parseFiddleFromZip}) without depending on a zip-writer package.
 * `files` maps each entry's path inside the archive to its text content.
 */
const buildStoredZip = (files: Readonly<Record<string, Buffer | string>>): Buffer => {
  const { centralParts, localParts } = storedZipEntryParts(files);
  const localSection = Buffer.concat(localParts);
  const centralSection = Buffer.concat(centralParts);

  const eocd = storedZipDirectoryEnd(
    Object.keys(files).length,
    localSection.length,
    centralSection.length,
  );

  return Buffer.concat([localSection, centralSection, eocd]);
};

const createAssetsFixture = (files: Readonly<Record<string, Buffer | string>>): string => {
  const assetsDir = mkdtempSync(join(tmpdir(), "mistria-fyi-assets-"));
  temporaryAssetsDirectories.push(assetsDir);
  onTestFinished(() => {
    const fixtureIndex = temporaryAssetsDirectories.indexOf(assetsDir);
    if (fixtureIndex !== -1) {
      temporaryAssetsDirectories.splice(fixtureIndex, 1);
    }
    rmSync(assetsDir, { force: true, recursive: true });
  });

  for (const [relativePath, contents] of Object.entries(files)) {
    const filePath = join(assetsDir, "fiddle", relativePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, contents);
  }

  return assetsDir;
};

/**
 * A {@link Localizer} running the real key derivation & fallback logic over in-memory tables,
 * keyed by game language code (e.g. `{ jpn: { "npcs/balor/name": "バロル" } }`). Languages without
 * a table fall back to English.
 */
const createMemoryLocalizer = (
  tables: Readonly<
    Partial<
      Record<TranslationDirectory, Readonly<Partial<Record<GameLanguageCode, TranslationTable>>>>
    >
  >,
): Localizer =>
  createLocalizer(
    (gameLanguage, directory) => new Map(Object.entries(tables[directory]?.[gameLanguage] ?? {})),
  );

/**
 * A fiddle fixture with provenance attached, so code calling {@link sourceFileFor} resolves each
 * top-level key to `<key>.toml` (or to the matching entry in `sourceFiles`) instead of crashing.
 * `ParsedGameData` is untyped TOML (`Record<string, unknown>`), so the overrides are too.
 */
const makeFiddle = (
  overrides: Readonly<Record<string, unknown>> = {},
  sourceFiles: Readonly<Record<string, string>> = {},
): ParsedGameData => {
  const sourceFileByRootPath = new Map(
    Object.keys(overrides).map((rootPath) => [rootPath, `${rootPath}.toml`]),
  );
  for (const [rootPath, sourceFile] of Object.entries(sourceFiles)) {
    sourceFileByRootPath.set(rootPath, sourceFile);
  }
  return attachProvenance(overrides, sourceFileByRootPath);
};

const removeAssetsFixtures = (): void => {
  for (const directory of temporaryAssetsDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
};

const requireGameAssetsDir = (): string => {
  const assetsDir = process.env.MISTRIA_ASSETS ?? defaultAssetsDir();
  const fiddleDir = join(assetsDir, "fiddle");
  if (!existsSync(fiddleDir) || !statSync(fiddleDir).isDirectory()) {
    throw new Error(
      `Game assets not found at ${fiddleDir}. Set MISTRIA_ASSETS to the assets directory.`,
    );
  }
  return assetsDir;
};

/**
 * A {@link Localizer} test double. Every locale gets `translate(input, locale)` or, when that
 * returns `undefined`, the English value; nothing is reported as a fallback. The method is a
 * `vi.fn`, so tests can assert on the inputs an extractor passes.
 */
const stubLocalizer = (
  translate: (input: LocalizeFieldInput, locale: LocaleCode) => string | undefined = () => {},
): StubLocalizer => ({
  localizeField: vi.fn<Localizer["localizeField"]>((input) => ({
    fallbackLocales: [],
    values: recordFromKeys<LocaleCode, string>(LOCALE_CODES, (locale) =>
      locale === "en" ? input.englishValue : (translate(input, locale) ?? input.englishValue),
    ),
  })),
});

/** Writes {@link buildStoredZip}'s output to a temp file and returns its path. */
const writeStoredZipFixture = (files: Readonly<Record<string, Buffer | string>>): string => {
  const dir = mkdtempSync(join(tmpdir(), "mistria-fyi-zip-"));
  onTestFinished(() => {
    rmSync(dir, { force: true, recursive: true });
  });
  const zipPath = join(dir, "assets.zip");
  writeFileSync(zipPath, buildStoredZip(files));
  return zipPath;
};

export {
  buildStoredZip,
  createAssetsFixture,
  createMemoryLocalizer,
  makeFiddle,
  removeAssetsFixtures,
  requireGameAssetsDir,
  stubLocalizer,
  writeStoredZipFixture,
};
