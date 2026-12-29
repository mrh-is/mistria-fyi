import { BYTES_PER_KB, BYTES_PER_MB } from "#lib/utils/units.js";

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
  | { readonly code: "corrupt" }
  | { readonly code: "decompressed-too-large"; readonly maxBytes: number }
  | { readonly code: "invalid-entry"; readonly entry: string }
  | { readonly code: "no-save-data" }
  | { readonly code: "too-large"; readonly maxBytes: number; readonly sizeBytes: number };

class SavArchiveError extends Error {
  readonly detail: SavArchiveErrorDetail;

  constructor(detail: SavArchiveErrorDetail, message: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "SavArchiveError";
    this.detail = detail;
  }
}

const corrupt = (message: string, options?: Readonly<ErrorOptions>): SavArchiveError =>
  new SavArchiveError({ code: "corrupt" }, message, options);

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

export { corrupt, formatSize, SavArchiveError };
export type { SavArchiveErrorDetail };
