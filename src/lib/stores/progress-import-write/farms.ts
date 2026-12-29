import {
  compareFarms,
  creationVersionsDiffer,
  mergeFarmIdentity,
} from "#lib/engine/save-identity.js";
import type { FarmIdentity, SaveImportMetadata } from "#lib/types/save-identity.js";
import { hasText } from "#lib/utils/has-text.js";

interface ManualFarmQuestion {
  readonly farm: string;
  readonly kind: "ask";
  readonly reason: "different" | "unnumbered";
}

/**
 * A confirmation is valid only for the farms compared in this write. The captured progress can
 * also conflict with the stored farm when another tab changed farms without a storage event.
 */
const manualFarmQuestion = (
  captured: FarmIdentity | null,
  stored: FarmIdentity | null,
  incoming: FarmIdentity | null,
): ManualFarmQuestion | undefined => {
  const different =
    manualFarmsDiffer(captured, stored) ||
    manualFarmsDiffer(captured, incoming) ||
    manualFarmsDiffer(stored, incoming);
  const unnumbered =
    incoming?.saveNumber === null && Boolean(captured?.saveNumber ?? stored?.saveNumber);
  if (!different && !unnumbered) {
    return undefined;
  }

  return {
    farm: JSON.stringify(
      [captured, stored, incoming].map((identity) => {
        if (!identity) {
          return null;
        }
        const { creationVersion: version, saveNumber } = identity;
        return [saveNumber, version && [version.major, version.minor, version.patch, version.pre]];
      }),
    ),
    kind: "ask",
    reason: different ? "different" : "unnumbered",
  };
};

const manualFarmsDiffer = (
  tracked: FarmIdentity | null,
  incoming: FarmIdentity | null,
): boolean => {
  if (!tracked || !incoming) {
    return false;
  }
  const match = compareFarms(tracked, incoming);
  return (
    match === "different" ||
    (match === "unidentified" &&
      creationVersionsDiffer(tracked.creationVersion, incoming.creationVersion))
  );
};

const importMetadata = (
  tracked: FarmIdentity | null,
  metadata: SaveImportMetadata,
): SaveImportMetadata => {
  const { identity } = metadata;
  if (identity.saveNumber === null && hasText(tracked?.saveNumber)) {
    return { ...metadata, identity: tracked };
  }
  return {
    ...metadata,
    identity:
      compareFarms(tracked, identity) === "same" ? mergeFarmIdentity(tracked, identity) : identity,
  };
};

export { importMetadata, manualFarmQuestion, manualFarmsDiffer };
export type { ManualFarmQuestion };
