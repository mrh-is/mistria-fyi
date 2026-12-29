import type { Mutable } from "#lib/utils/mutable.js";

import { SavArchiveError, corrupt, formatSize } from "./sav-archive-error.js";
import { encodeSavEntries, savEntries } from "./sav-entries.js";
import type { SaveBundle } from "./save-bundle.js";
import {
  hasProgressSection,
  isIdentitySection,
  isProgressSection,
  isSaveSection,
} from "./save-bundle.js";

/** Maximum compressed input size: over 27x the measured 298,271-byte late-game fixture. */
const MAX_COMPRESSED_SIZE = 8_388_608;

/** Maximum output size: over 20x the measured 3,216,869-byte late-game fixture. */
const MAX_DECOMPRESSED_SIZE = 67_108_864;

interface ParseSavLimits {
  readonly maxCompressedSize: number;
  readonly maxDecompressedSize: number;
}

const DEFAULT_LIMITS: ParseSavLimits = {
  maxCompressedSize: MAX_COMPRESSED_SIZE,
  maxDecompressedSize: MAX_DECOMPRESSED_SIZE,
};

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

const joinChunks = (chunks: readonly Uint8Array[], totalLen: number): Uint8Array => {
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

const extractBundle = (data: Uint8Array): Mutable<SaveBundle> => {
  const decoder = new TextDecoder();
  const bundle: Mutable<SaveBundle> = {};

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

const readIdentityEntry = (
  bundle: Mutable<SaveBundle>,
  name: "header" | "info",
  text: string,
): void => {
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

export { MAX_COMPRESSED_SIZE, MAX_DECOMPRESSED_SIZE, parseSavArchive, pruneSavArchive };
