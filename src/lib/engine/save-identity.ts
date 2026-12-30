import type { FarmIdentity, SaveImportMetadata } from "#lib/types/save-identity.js";
import { hasText } from "#lib/utils/has-text.js";

import { isSaveSection } from "./save-bundle.js";
import type { SaveBundle } from "./save-bundle.js";

const part = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const name = (value: unknown): null | string =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** Optional metadata never prevents progress from importing. Copy only recognized fields. */
const readSaveIdentity = (bundle: SaveBundle): Omit<SaveImportMetadata, "importedAt"> => {
  const raw = bundle.info?.creation_version;
  const creationVersion =
    isSaveSection(raw) &&
    part(raw.major) &&
    part(raw.minor) &&
    part(raw.patch) &&
    (raw.pre === undefined || raw.pre === null || typeof raw.pre === "string")
      ? { major: raw.major, minor: raw.minor, patch: raw.patch, pre: raw.pre ?? null }
      : null;
  return {
    farmName: name(bundle.player?.farm_name) ?? name(bundle.header?.farm_name),
    identity: { creationVersion, saveNumber: bundle.saveNumber ?? null },
    playerName: name(bundle.player?.name) ?? name(bundle.header?.name),
  };
};

/**
 * How a save's farm relates to the farm stored progress tracks. The random game number decides;
 * the creation version, when both sides could read it, guards against two games drawing the same
 * number. Progress never identified, or a save whose number is unknown (a renamed file), is
 * `unidentified`: only the player can say whether it's the same farm.
 */
type FarmMatch = "different" | "same" | "unidentified";

const compareFarms = (tracked: FarmIdentity | null, incoming: FarmIdentity): FarmMatch => {
  if (!hasText(tracked?.saveNumber) || !hasText(incoming.saveNumber)) {
    return "unidentified";
  }
  if (tracked.saveNumber !== incoming.saveNumber) {
    return "different";
  }
  return creationVersionsDiffer(tracked.creationVersion, incoming.creationVersion)
    ? "different"
    : "same";
};

/** A version mismatch is evidence of different farms only when both versions are readable. */
const creationVersionsDiffer = (
  left: FarmIdentity["creationVersion"],
  right: FarmIdentity["creationVersion"],
): boolean =>
  left !== null &&
  right !== null &&
  (left.major !== right.major ||
    left.minor !== right.minor ||
    left.patch !== right.patch ||
    left.pre !== right.pre);

/** The incoming identity, keeping any part only the stored one could read. */
const mergeFarmIdentity = (tracked: FarmIdentity | null, incoming: FarmIdentity): FarmIdentity => ({
  creationVersion: incoming.creationVersion ?? tracked?.creationVersion ?? null,
  saveNumber: incoming.saveNumber ?? tracked?.saveNumber ?? null,
});

export { compareFarms, creationVersionsDiffer, mergeFarmIdentity, readSaveIdentity };
export type { FarmMatch };
