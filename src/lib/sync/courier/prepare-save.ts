import { pruneSavArchive } from "#lib/engine/parse-sav.js";

import { readSaveFile } from "../read-save.js";

/** The save without what followers don't need, or `undefined` when it can't be pruned. */
const pruneSave = async (file: File): Promise<Uint8Array<ArrayBuffer> | undefined> => {
  try {
    return await pruneSavArchive(file);
  } catch {
    return undefined;
  }
};

/** A save this build can't read but can still prune goes up without one, for a newer build. */
const playtimeOf = async (file: File): Promise<number | undefined> => {
  try {
    const { playtime } = await readSaveFile(file);
    return playtime;
  } catch {
    return undefined;
  }
};

export { playtimeOf, pruneSave };
