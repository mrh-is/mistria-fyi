import type { Source, SourceTuple } from "#lib/types/acquisition.js";
import { isNonEmptyArray, recordMap } from "#lib/utils/record.js";

/**
 * A sourced entity before assembly attaches its acquisition sources: the same fields, but with a
 * possibly empty source list. Extractors build these; `finalizeSources` turns them into the
 * contract's `SourcedEntity` shape.
 */
type SourceDraft<Sourced extends { sources: SourceTuple }> = {
  sources: Source[];
} & Omit<Sourced, "sources">;

/** Narrows an entity's sources to the contract's non-empty tuple, throwing when there are none. */
const requireSources = (fieldPath: string, sources: Source[]): SourceTuple => {
  if (!isNonEmptyArray(sources)) {
    throw new Error(`${fieldPath} has no acquisition sources`);
  }
  return sources;
};

/**
 * Finalizes a record of drafts whose sources must be non-empty, keeping key order and every other
 * field. Throws on the first entity without sources rather than emitting a false `SourceTuple`.
 */
const finalizeSources = <Key extends string, Draft extends { sources: Source[] }>(
  path: string,
  drafts: Record<Key, Draft>,
): Record<Key, { sources: SourceTuple } & Omit<Draft, "sources">> =>
  recordMap(drafts, (draft, id) => ({
    ...draft,
    sources: requireSources(`${path}.${id}`, draft.sources),
  }));

export { finalizeSources, requireSources };
export type { SourceDraft };
