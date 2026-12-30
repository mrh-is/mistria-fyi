import { CONTAINERS, DOMAINS } from "#scripts/game-update-report/domains";
import { difference, fieldNames, isRecord, record } from "#scripts/game-update-report/entries";

interface ContainerKeyDiff {
  readonly added: readonly string[];
  readonly name: string;
  readonly removed: readonly string[];
}

interface DomainDiff {
  readonly added: readonly string[];
  readonly baseCount: number;
  readonly fieldsAdded: readonly string[];
  readonly fieldsRemoved: readonly string[];
  readonly headCount: number;
  readonly name: string;
  readonly removed: readonly string[];
}

interface DataComparison {
  readonly baseVersion: string;
  readonly containers: readonly ContainerKeyDiff[];
  readonly domains: readonly DomainDiff[];
  readonly headVersion: string;
  readonly topLevelAdded: readonly string[];
  readonly topLevelRemoved: readonly string[];
}

const versionOf = (data: Readonly<Record<string, unknown>>): string =>
  typeof data.version === "string" ? data.version : "unknown";

const asRecord = (data: unknown, label: string): Record<string, unknown> => {
  if (!isRecord(data)) {
    throw new Error(`The ${label} tracker data is not an object.`);
  }
  return data;
};

/** The domain-by-domain comparison of two tracker data documents. */
const compareData = (base: unknown, head: unknown): DataComparison => {
  const baseData = asRecord(base, "baseline");
  const headData = asRecord(head, "candidate");
  const baseKeys = new Set(Object.keys(baseData));
  const headKeys = new Set(Object.keys(headData));
  const domains = DOMAINS.map((domain): DomainDiff => {
    const before = domain.entries(baseData);
    const after = domain.entries(headData);
    const beforeIds = new Set(before.keys());
    const afterIds = new Set(after.keys());
    const beforeFields = fieldNames(before);
    const afterFields = fieldNames(after);
    return {
      added: difference(afterIds, beforeIds),
      baseCount: before.size,
      fieldsAdded: difference(afterFields, beforeFields),
      fieldsRemoved: difference(beforeFields, afterFields),
      headCount: after.size,
      name: domain.name,
      removed: difference(beforeIds, afterIds),
    };
  });
  // A container new or gone at the top level is already reported there, so only shared ones count.
  const shared = CONTAINERS.filter((name) => baseKeys.has(name) && headKeys.has(name));
  const containers = shared.map((name): ContainerKeyDiff => {
    const before = new Set(Object.keys(record(baseData[name], name)));
    const after = new Set(Object.keys(record(headData[name], name)));
    return { added: difference(after, before), name, removed: difference(before, after) };
  });
  return {
    baseVersion: versionOf(baseData),
    containers,
    domains,
    headVersion: versionOf(headData),
    topLevelAdded: difference(headKeys, baseKeys),
    topLevelRemoved: difference(baseKeys, headKeys),
  };
};

export { compareData };
export type { ContainerKeyDiff, DataComparison, DomainDiff };
