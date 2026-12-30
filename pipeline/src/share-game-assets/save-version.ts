import { inflateSync } from "node:zlib";

import { expectNumber, expectRecord } from "../data-shapes.js";

const U64_BYTES = 8;

const readSaveInfoVersion = (text: string, sourcePath: string): string | undefined => {
  const info = expectRecord(JSON.parse(text), {
    fieldPath: "info",
    sourcePath,
  });
  if (info.version === undefined || info.version === null) {
    return undefined;
  }
  const version = expectRecord(info.version, { fieldPath: "info.version", sourcePath });
  return ["major", "minor", "patch"]
    .map((part) => expectNumber(version[part], { fieldPath: `info.version.${part}`, sourcePath }))
    .join(".");
};

const createSaveEntryReader = (data: Buffer) => {
  let offset = 0;
  const readLength = () => {
    const value = Number(data.readBigUInt64LE(offset));
    offset += U64_BYTES;
    return value;
  };
  const readEntryHeader = () => {
    const nameLength = readLength();
    const name = data.toString("utf8", offset, offset + nameLength);
    offset += nameLength;
    const length = readLength();
    return { length, name };
  };
  return {
    readEntryHeader,
    readLength,
    readText: (length: number) => data.toString("utf8", offset, offset + length),
    skip: (length: number) => {
      offset += length;
    },
  };
};

/**
 * The game version that last wrote a `.sav` file, from its `info` entry, or `undefined` when the save
 * has none. `sourcePath` names the file in an error.
 */
const readSaveGameVersion = (sav: Uint8Array, sourcePath: string): string | undefined => {
  const data = Buffer.from(inflateSync(sav));
  const { readEntryHeader, readLength, readText, skip } = createSaveEntryReader(data);

  const entryCount = readLength();
  for (let index = 0; index < entryCount; index++) {
    const { length, name } = readEntryHeader();
    if (name === "info") {
      return readSaveInfoVersion(readText(length), sourcePath);
    }
    skip(length);
  }
  return undefined;
};

export { readSaveGameVersion };
