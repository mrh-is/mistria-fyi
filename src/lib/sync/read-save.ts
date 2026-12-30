import type { GameDate } from "#lib/engine/game-calendar.js";
/**
 * Reading a save file for sync: the dropped autosave on the gaming computer, or the save inside a
 * followed code's envelope. Both read the save's own container format with the importer's parser.
 */
import { extractSave, progressOfExtraction, unpackSavFile } from "#lib/engine/import-save.js";
import type { SaveExtraction } from "#lib/engine/import-save/extraction.js";
import { isSaveSection } from "#lib/engine/save-bundle.js";
import { readSaveIdentity } from "#lib/engine/save-identity.js";
import type { SyncReceipt } from "#lib/engine/sync-apply.js";
import { readGameDate } from "#lib/engine/sync-freshness.js";

import { toBase64url } from "./follow/encoding.js";
import type { SavePayload } from "./follow/payload.js";
import type { SyncApplyStamp, SyncedSave } from "./lane-state.js";

/** A save file read for sync, with the file it came from. */
interface ReadSave extends SyncedSave {
  readonly extraction: SaveExtraction;
  readonly fileName: string;
  readonly gameDate: GameDate | undefined;
  /** Numeric current version from `info.version`, rather than the farm's creation version. */
  readonly gameVersion: null | string;
  /** The SHA-256 of the file's bytes, in base64url; what a receipt remembers it by. */
  readonly hash: string;
  /** The file's modification time, in Unix milliseconds. */
  readonly modified: number;
  /** Every name the save holds, which can differ by section; only ever used to redact them. */
  readonly names: { readonly farm: readonly string[]; readonly player: readonly string[] };
}

const strings = (...values: readonly unknown[]): string[] =>
  values.filter((value) => typeof value === "string");

const hashFile = async (file: File): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return toBase64url(new Uint8Array(digest));
};

/** Major, minor, & patch. */
const VERSION_PARTS = 3;

/** Reads a `.sav` file. Throws `SavArchiveError` when it isn't one this build can read. */
const readSaveFile = async (file: File, now = Date.now()): Promise<ReadSave> => {
  const bundle = await unpackSavFile(file);
  const extraction = extractSave(bundle);
  const { completed, day, playtime } = progressOfExtraction(extraction);
  const rawVersion = bundle.info?.version;
  const parts = isSaveSection(rawVersion)
    ? [rawVersion.major, rawVersion.minor, rawVersion.patch]
    : [];
  const gameVersion =
    parts.length === VERSION_PARTS &&
    parts.every((part) => typeof part === "number" && Number.isSafeInteger(part) && part >= 0)
      ? parts.join(".")
      : null;
  return {
    completed,
    day,
    extraction,
    fileName: file.name,
    gameDate: readGameDate(bundle),
    gameVersion,
    hash: await hashFile(file),
    metadata: { ...readSaveIdentity(bundle), importedAt: now },
    modified: file.lastModified,
    names: {
      farm: strings(bundle.player?.farm_name, bundle.header?.farm_name),
      player: strings(bundle.player?.name, bundle.header?.name),
    },
    playtime,
  };
};

/** Reads the save inside an opened envelope, under the file name it travelled with. */
const readSavePayload = ({ header, save }: SavePayload, now = Date.now()): Promise<ReadSave> => {
  const file = new File([save], header.fileName, { lastModified: header.modified });
  return readSaveFile(file, now);
};

/**
 * What applying `save` leaves in `local`. `envelope` is the mailbox & counter it came through; a
 * computer's own save has none.
 */
const stampOf = (
  save: ReadSave,
  envelope?: Required<Pick<SyncReceipt, "counter" | "mailboxId">>,
): SyncApplyStamp => ({
  gameDate: save.gameDate,
  modified: save.modified,
  receipt: { hash: save.hash, ...envelope },
});

export { readSaveFile, readSavePayload, stampOf };
export type { ReadSave };
