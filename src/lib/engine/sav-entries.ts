import { corrupt } from "./sav-archive-error.js";

const U32_BYTES = 4;

const U64_BYTES = 8;

/** How many values a u32 can hold. */
const U32_RANGE = 0x1_00_00_00_00;

/** Far more entries, & far longer names, than any real save has. */
const MAX_ENTRIES = 10_000;

const MAX_NAME_BYTES = 1000;

const writeSavBytes = (view: DataView, offset: number, bytes: Uint8Array): number => {
  view.setBigUint64(offset, BigInt(bytes.length), true);
  new Uint8Array(view.buffer).set(bytes, offset + U64_BYTES);
  return offset + U64_BYTES + bytes.length;
};

const encodeSavEntries = (entries: readonly SavEntry[]): Uint8Array<ArrayBuffer> => {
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

/** One entry of the container, with its bytes unread. */
interface SavEntry {
  readonly data: Uint8Array;
  readonly name: string;
  readonly nameBytes: Uint8Array;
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

/** Read a u64 little-endian value as a JS number (safe for lengths up to 2^53). */
const u64 = (view: DataView, offset: number): number => {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + U32_BYTES, true);
  return lo + hi * U32_RANGE;
};

export { encodeSavEntries, savEntries };
