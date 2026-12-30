/** One human-reviewed fact, including the evidence needed to revisit it. */
interface ReviewedEntry<Value> {
  readonly evidence: string;
  readonly id: string;
  readonly reason: string;
  readonly value: Value;
}

interface ReviewedEntryCheck<Value> {
  readonly isNative?: (entry: ReviewedEntry<Value>) => boolean;
  readonly nativeIds: ReadonlySet<string>;
}

/** Validate against the parsed game tables, before any filtering or emitted registry is built. */
const validateReviewedEntries = <Value>(
  label: string,
  entries: readonly ReviewedEntry<Value>[],
  { isNative = () => false, nativeIds }: ReviewedEntryCheck<Value>,
): void => {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry.id.trim() || !entry.evidence.trim() || !entry.reason.trim() || seen.has(entry.id)) {
      throw new Error(`Invalid or duplicate reviewed ${label} entry: ${entry.id}`);
    }
    seen.add(entry.id);
    if (!nativeIds.has(entry.id)) {
      throw new Error(
        `Missing reviewed ${label} target in native game data: ${entry.id} (missing-target ${label}.${entry.id})`,
      );
    }
    if (isNative(entry)) {
      throw new Error(
        `Obsolete reviewed ${label} entry now encoded in native game data: ${entry.id}`,
      );
    }
  }
};

const entriesToRecord = <Value>(entries: readonly ReviewedEntry<Value>[]): Record<string, Value> =>
  Object.fromEntries(entries.map(({ id, value }) => [id, value]));

const entriesFromRecord = <Value>(
  values: Readonly<Record<string, Value>>,
  evidence: string,
  reason: string,
): ReviewedEntry<Value>[] =>
  Object.entries(values).map(([id, value]) => ({ evidence, id, reason, value }));

export { entriesFromRecord, entriesToRecord, validateReviewedEntries };
export type { ReviewedEntry };
