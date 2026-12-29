import { looseObject, nullable, object, safeParse, string } from "valibot";

import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

import { readProgressBlob } from "../progress-storage.js";
import type { SerializedState } from "./schemas.js";
import { FiniteNumberSchema, VersionSchema } from "./schemas.js";
import type { ProgressSnapshot } from "./serialize.js";
import { serializeStoredProgress, serializedState } from "./serialize.js";

/** The outgoing farm's progress, kept in this device's `local` section when sync switches farms. */
interface FarmSwitchBackup {
  /** A backup of the outgoing farm, restorable as is. It never holds a `local` section itself. */
  backup: SerializedState;
  farmName: null | string;
  /** When the switch happened, in Unix milliseconds. */
  savedAt: number;
}

interface FarmSwitchMetadata {
  local: DeepReadonly<DeviceLocalState>;
  savedAt?: number;
}

/**
 * The stored form of a farm switch: the new farm's progress, with the outgoing farm's backup in
 * this device's `local` section, so one write lands both or neither. The backup replaces any
 * earlier one rather than nesting it. `null` when the backup wouldn't restore, so the switch must
 * not happen.
 */
const serializeFarmSwitch = (
  next: ProgressSnapshot,
  outgoing: ProgressSnapshot,
  { local, savedAt = Date.now() }: FarmSwitchMetadata,
): null | string => {
  const backup = serializedState(outgoing);
  if (readProgressBlob(JSON.stringify(backup), "strict").kind !== "ok") {
    return null;
  }
  const farmSwitchBackup: FarmSwitchBackup = {
    backup,
    farmName: outgoing.lastImport?.farmName ?? null,
    savedAt,
  };
  return serializeStoredProgress(next, { ...local, farmSwitchBackup });
};

const FarmSwitchBackupSchema = object({
  backup: looseObject({ version: VersionSchema }),
  farmName: nullable(string()),
  savedAt: FiniteNumberSchema,
});

/**
 * The farm-switch backup in a `local` section, or `undefined` when it holds none it can offer. A
 * backup from a newer build still reads here; restoring it reports that it can't be restored.
 */
const readFarmSwitchBackup = (
  local: DeepReadonly<DeviceLocalState>,
): FarmSwitchBackup | undefined => {
  const parsed = safeParse(FarmSwitchBackupSchema, local.farmSwitchBackup);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- restoring the backup runs the strict reader, which checks everything past its version
  return parsed.success ? (parsed.output as unknown as FarmSwitchBackup) : undefined;
};

export { readFarmSwitchBackup, serializeFarmSwitch };
export type { FarmSwitchBackup };
