import { BYTES_PER_KB, BYTES_PER_MB } from "#lib/utils/units.js";

import {
  hasProgressSection,
  isIdentitySection,
  isProgressSection,
  isSaveSection,
} from "./save-bundle.js";
import type { SaveBundle } from "./save-bundle.js";

/** Maximum compressed input size: over 27x the measured 298,271-byte late-game fixture. */
const MAX_COMPRESSED_SIZE = 8_388_608;
const U32_BYTES = 4;
const U64_BYTES = 8;
/** How many values a u32 can hold. */
const U32_RANGE = 0x1_00_00_00_00;
/** Far more entries, & far longer names, than any real save has. */
const MAX_ENTRIES = 10_000;
const MAX_NAME_BYTES = 1000;

/** Maximum output size: over 20x the measured 3,216,869-byte late-game fixture. */
const MAX_DECOMPRESSED_SIZE = 67_108_864;

interface ParseSavLimits {
  maxCompressedSize: number;
  maxDecompressedSize: number;
}

const DEFAULT_LIMITS: ParseSavLimits = {
  maxCompressedSize: MAX_COMPRESSED_SIZE,
  maxDecompressedSize: MAX_DECOMPRESSED_SIZE,
};

/**
 * Why a .sav file could not be read. The UI localizes the detail; the English message is for
 * debugging only.
 *
 * - `too-large`: the file exceeds the compressed size limit.
 * - `decompressed-too-large`: the decompressed data exceeds its size limit.
 * - `corrupt`: the file isn't valid compressed save data.
 * - `invalid-entry`: a recognized entry isn't a JSON object.
 * - `no-save-data`: the file has none of the player, gamedata, or quests entries.
 */
type SavArchiveErrorDetail =
  | { code: "corrupt" }
  | { code: "decompressed-too-large"; maxBytes: number }
  | { code: "invalid-entry"; entry: string }
  | { code: "no-save-data" }
  | { code: "too-large"; maxBytes: number; sizeBytes: number };

class SavArchiveError extends Error {
  readonly detail: SavArchiveErrorDetail;

  constructor(detail: SavArchiveErrorDetail, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SavArchiveError";
    this.detail = detail;
  }
}

/**
 * Parse a Fields of Mistria .sav file entirely in the browser.
 *
 * Format (after zlib decompression):
 *   [u64 LE entry_count]
 *   repeated entry_count times:
 *     [u64 LE name_len][name bytes (UTF-8)][u64 LE data_len][data bytes (UTF-8 JSON)]
 *
 * We extract the "player", "gamedata", and "quests" entries, which record progress, and the
 * "header" & "info" entries, which identify the save, and parse them as JSON. Every rejection is a
 * {@link SavArchiveError}.
 */
const parseSavArchive = async (
  file: File,
  limits: ParseSavLimits = DEFAULT_LIMITS,
): Promise<SaveBundle> => {
  if (file.size > limits.maxCompressedSize) {
    throw new SavArchiveError(
      { code: "too-large", maxBytes: limits.maxCompressedSize, sizeBytes: file.size },
      `Save file is too large (${formatSize(file.size)}). ` +
        `Maximum supported size is ${formatSize(limits.maxCompressedSize)}.`,
    );
  }

  const compressed = await file.arrayBuffer();
  const decompressed = await decompressSave(compressed, limits.maxDecompressedSize);
  const bundle = extractBundle(decompressed);
  const saveNumber = /^game-(?<saveNumber>\d+)-(?:autosave|\d+)\.sav$/iu.exec(file.name)?.[1];
  if (saveNumber !== undefined) {
    bundle.saveNumber = saveNumber;
  }
  return bundle;
};

/** The sections no importer reads, which sync leaves behind (`docs/sync.md` § The courier). */
const PRUNED_SECTIONS: ReadonlySet<string> = new Set(["date_photos", "farm", "game_stats"]);

/**
 * A save without {@link PRUNED_SECTIONS}, in the save's own container format, so every reader reuses
 * {@link parseSavArchive}. The other entries stay byte for byte in their original order. Throws
 * {@link SavArchiveError} when `file` isn't a save: it can't be walked, or holds no progress section.
 */
const pruneSavArchive = async (
  file: Blob,
  limits: ParseSavLimits = DEFAULT_LIMITS,
): Promise<Uint8Array<ArrayBuffer>> => {
  if (file.size > limits.maxCompressedSize) {
    throw new SavArchiveError(
      { code: "too-large", maxBytes: limits.maxCompressedSize, sizeBytes: file.size },
      `Save file is too large (${formatSize(file.size)}).`,
    );
  }
  const decompressed = await decompressBlob(file, limits.maxDecompressedSize);
  const entries = [...savEntries(decompressed)];
  if (!entries.some(({ name }) => isProgressSection(name))) {
    throw new SavArchiveError(
      { code: "no-save-data" },
      "No recognized save data found in this .sav file.",
    );
  }
  const kept = entries.filter(({ name }) => !PRUNED_SECTIONS.has(name));
  const pruned = encodeSavEntries(kept);
  const compressed = new Blob([pruned]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
};

const decompressSave = async (
  compressed: ArrayBuffer,
  maxDecompressedSize: number,
): Promise<Uint8Array> => {
  try {
    return await decompress(compressed, maxDecompressedSize);
  } catch (error) {
    if (error instanceof SavArchiveError) {
      throw error;
    }
    throw corrupt("Save file is not valid compressed data", { cause: error });
  }
};

const decompressBlob = async (file: Blob, maxDecompressedSize: number): Promise<Uint8Array> => {
  let compressed: ArrayBuffer;
  try {
    compressed = await file.arrayBuffer();
  } catch (error) {
    if (error instanceof SavArchiveError) {
      throw error;
    }
    throw corrupt("Save file is not valid compressed data", { cause: error });
  }
  return decompressSave(compressed, maxDecompressedSize);
};

const writeSavBytes = (view: DataView, offset: number, bytes: Uint8Array): number => {
  view.setBigUint64(offset, BigInt(bytes.length), true);
  new Uint8Array(view.buffer).set(bytes, offset + U64_BYTES);
  return offset + U64_BYTES + bytes.length;
};

const encodeSavEntries = (entries: SavEntry[]): Uint8Array<ArrayBuffer> => {
  const length = entries.reduce(
    (total, { data, nameBytes }) => total + 2 * U64_BYTES + nameBytes.length + data.length,
    U64_BYTES,
  );
  const pruned = new Uint8Array(length);
  const view = new DataView(pruned.buffer);
  view.setBigUint64(0, BigInt(entries.length), true);
  let offset = U64_BYTES;
  for (const { data, nameBytes } of entries) {
    offset = writeSavBytes(view, offset, nameBytes);
    offset = writeSavBytes(view, offset, data);
  }
  return pruned;
};

const corrupt = (message: string, options?: ErrorOptions): SavArchiveError =>
  new SavArchiveError({ code: "corrupt" }, message, options);

const decompress = async (
  compressed: ArrayBuffer,
  maxDecompressedSize: number,
): Promise<Uint8Array> => {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  // Write and drain concurrently — awaiting write before reading can deadlock
  // if the stream's internal buffer fills up before we start consuming.
  const writeAndClose = async () => {
    await writer.write(new Uint8Array(compressed));
    await writer.close();
  };

  const [, { chunks, totalLen }] = await Promise.all([
    writeAndClose(),
    drainDecompressed(reader, maxDecompressedSize),
  ]);

  return joinChunks(chunks, totalLen);
};

const joinChunks = (chunks: Uint8Array[], totalLen: number): Uint8Array => {
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
};

const rejectDecompressedSize = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxDecompressedSize: number,
): Promise<never> => {
  await reader.cancel();
  throw new SavArchiveError(
    { code: "decompressed-too-large", maxBytes: maxDecompressedSize },
    `Decompressed save data exceeds the maximum supported size ` +
      `(${formatSize(maxDecompressedSize)}). The file may be corrupt.`,
  );
};

const drainDecompressed = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxDecompressedSize: number,
) => {
  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- stream reads must be sequential; each read depends on the previous one
    const { done, value } = await reader.read();
    if (done) {
      return { chunks, totalLen };
    }
    chunks.push(value);
    totalLen += value.length;
    if (totalLen > maxDecompressedSize) {
      // oxlint-disable-next-line no-await-in-loop -- cancels the stream, then exits the read loop by throwing
      await rejectDecompressedSize(reader, maxDecompressedSize);
    }
  }
};

/** One entry of the container, with its bytes unread. */
interface SavEntry {
  data: Uint8Array;
  name: string;
  nameBytes: Uint8Array;
}

/**
 * Walks the container's entries in order, throwing on anything that isn't one.
 *
 * @yields {SavEntry} Each entry in the file's order.
 */
const savEntries = function* savEntries(data: Uint8Array): Generator<SavEntry> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const decoder = new TextDecoder();

  const entryCount = readEntryCount(view);
  let offset = U64_BYTES;

  for (let index = 0; index < entryCount; index++) {
    const nameBytes = readEntryName(view, data, offset);
    offset += U64_BYTES + nameBytes.length;
    const entry = readEntryData(view, data, offset);

    yield {
      data: entry,
      name: decoder.decode(nameBytes),
      nameBytes,
    };
    offset += U64_BYTES + entry.length;
  }
};

const readEntryCount = (view: DataView): number => {
  if (view.byteLength < U64_BYTES) {
    throw corrupt("Not a valid .sav file: too short");
  }

  const entryCount = u64(view, 0);
  if (entryCount > MAX_ENTRIES) {
    throw corrupt("Not a valid .sav file: implausible entry count");
  }

  return entryCount;
};

const readEntryName = (view: DataView, data: Uint8Array, offset: number): Uint8Array => {
  if (offset + U64_BYTES > data.length) {
    throw corrupt("Unexpected end of .sav file while reading entry name length");
  }
  const length = u64(view, offset);
  const start = offset + U64_BYTES;
  if (length > MAX_NAME_BYTES || start + length > data.length) {
    throw corrupt("Not a valid .sav file: invalid entry name length");
  }
  return data.subarray(start, start + length);
};

const readEntryData = (view: DataView, data: Uint8Array, offset: number): Uint8Array => {
  if (offset + U64_BYTES > data.length) {
    throw corrupt("Unexpected end of .sav file while reading entry data length");
  }
  const length = u64(view, offset);
  const start = offset + U64_BYTES;
  if (start + length > data.length) {
    throw corrupt("Unexpected end of .sav file: entry data extends past end");
  }
  return data.subarray(start, start + length);
};

const extractBundle = (data: Uint8Array): SaveBundle => {
  const decoder = new TextDecoder();
  const bundle: SaveBundle = {};

  for (const { data: entry, name } of savEntries(data)) {
    if (isIdentitySection(name)) {
      readIdentityEntry(bundle, name, decoder.decode(entry));
    } else if (isProgressSection(name)) {
      const jsonStr = decoder.decode(entry);
      bundle[name] = parseProgressSection(name, jsonStr);
    }
  }

  if (!hasProgressSection(bundle)) {
    throw new SavArchiveError(
      { code: "no-save-data" },
      "No recognized save data found in this .sav file. Expected player, gamedata, or quests entries.",
    );
  }

  return bundle;
};

const readIdentityEntry = (bundle: SaveBundle, name: "header" | "info", text: string): void => {
  // Identity sections only label the save, so an unreadable one never blocks the import:
  // it's left out, and extraction reports its fields absent.
  const parsed = tryParseJson(text);
  if (isSaveSection(parsed)) {
    bundle[name] = parsed;
  }
};

const parseProgressSection = (name: string, jsonStr: string) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (error) {
    throw new SavArchiveError(
      { code: "invalid-entry", entry: name },
      `Failed to parse "${name}" entry: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (!isSaveSection(parsed)) {
    throw new SavArchiveError(
      { code: "invalid-entry", entry: name },
      `Entry "${name}" is not a JSON object`,
    );
  }
  return parsed;
};

const tryParseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** Format a byte count for the English debugging message; the UI formats sizes per locale. */
const formatSize = (bytes: number): string => {
  if (bytes < BYTES_PER_KB) {
    return `${bytes} B`;
  }
  if (bytes < BYTES_PER_MB) {
    return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  }
  return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
};

/** Read a u64 little-endian value as a JS number (safe for lengths up to 2^53). */
const u64 = (view: DataView, offset: number): number => {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + U32_BYTES, true);
  return lo + hi * U32_RANGE;
};

export {
  MAX_COMPRESSED_SIZE,
  MAX_DECOMPRESSED_SIZE,
  parseSavArchive,
  pruneSavArchive,
  SavArchiveError,
};
export type { SavArchiveErrorDetail };
