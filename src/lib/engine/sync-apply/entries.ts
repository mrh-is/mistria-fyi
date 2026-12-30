import { mutableCopy } from "#lib/utils/mutable.js";
import type { Mutable } from "#lib/utils/mutable.js";

import type { SyncField, SyncState } from "./contract.js";

const fieldKeys = (keys: Iterable<string>, field: SyncField): string[] =>
  [...keys].filter((key) => key === field || key.startsWith(`${field}/`));

const cloneState = (state: SyncState): Mutable<SyncState> => mutableCopy(state);

const ownEntry = <Value>(record: Readonly<Record<string, Value>>, key: string): undefined | Value =>
  Object.hasOwn(record, key) ? record[key] : undefined;

const withoutKey = <Value>(
  record: Readonly<Record<string, Value>>,
  key: string,
): Record<string, Value> => {
  const { [key]: _removed, ...kept } = record;
  return kept;
};

export { cloneState, fieldKeys, ownEntry, withoutKey };
