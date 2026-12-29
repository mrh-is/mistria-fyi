import type {
  AnimalId,
  CosmeticId,
  ItemId,
  PetCosmeticSetId,
  RecipeId,
} from "#lib/types/tracker-data.js";

import { compareStrings } from "../ordering.js";
import type { PipelineSource as Source } from "./pipeline-source.js";

interface SourceProvenance {
  readonly fieldPath: string;
  readonly sourcePath: string;
}

const provenanceBySource = new WeakMap<object, Map<string, SourceProvenance>>();

const recordProvenance = (
  source: Source,
  targetPath: string,
  provenance: SourceProvenance,
): void => {
  let provenanceByTarget = provenanceBySource.get(source);
  if (!provenanceByTarget) {
    provenanceByTarget = new Map();
    provenanceBySource.set(source, provenanceByTarget);
  }
  provenanceByTarget.set(targetPath, provenance);
};

/** Each kind of target's IDs, by the namespace its field paths start with. */
interface TargetIds {
  readonly animalCosmetics: `${AnimalId}:${CosmeticId}`;
  readonly cosmetics: CosmeticId;
  readonly items: ItemId;
  readonly petCosmetics: PetCosmeticSetId;
  readonly recipes: RecipeId;
}

class SourceAccumulator<Namespace extends keyof TargetIds> {
  readonly #sourcesByTarget = new Map<TargetIds[Namespace], Map<string, Source>>();

  readonly #targetNamespace: Namespace;

  constructor(targetNamespace: Namespace) {
    this.#targetNamespace = targetNamespace;
  }

  add(targetId: TargetIds[Namespace], source: Source, provenance?: SourceProvenance): void {
    let sources = this.#sourcesByTarget.get(targetId);
    if (!sources) {
      sources = new Map();
      this.#sourcesByTarget.set(targetId, sources);
    }

    const identity = canonicalSourceJson(source);
    if (!sources.has(identity)) {
      sources.set(identity, source);
      if (provenance) {
        recordProvenance(source, `${this.#targetNamespace}.${targetId}`, provenance);
      }
    }
  }

  entries(): [TargetIds[Namespace], Source[]][] {
    return [...this.#sourcesByTarget.entries()]
      .toSorted(([left], [right]) => compareStrings(left, right))
      .map(([targetId, sources]) => [targetId, sortedSources(sources)]);
  }

  get(targetId: TargetIds[Namespace]): Source[] {
    return sortedSources(this.#sourcesByTarget.get(targetId));
  }

  replace(
    targetId: TargetIds[Namespace],
    sources: readonly Source[],
    provenance?: SourceProvenance,
  ): void {
    this.#sourcesByTarget.delete(targetId);
    for (const source of sources) {
      this.add(targetId, source, provenance);
    }
  }

  toRecord(): Record<TargetIds[Namespace], Source[]> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- entries() yields only this namespace's IDs; Object.fromEntries widens them to string
    return Object.fromEntries(this.entries()) as Record<TargetIds[Namespace], Source[]>;
  }
}

const sortedSources = (sources: ReadonlyMap<string, Source> | undefined): Source[] => {
  if (!sources) {
    return [];
  }
  return [...sources.entries()]
    .map(([, source]) => source)
    .toSorted(
      (left, right) =>
        compareStrings(legacySourceSortJson(left), legacySourceSortJson(right)) ||
        compareStrings(canonicalSourceJson(left), canonicalSourceJson(right)),
    );
};

const canonicalSourceJson = (source: Source): string =>
  // A source's gate is part of its identity. Distinct gates represent distinct acquisition
  // alternatives; dropping one would make the result depend on collector order.
  stableJson(source);

const legacySourceSortJson = (source: Source): string => {
  const { stockGate, ...publicSource } = source;
  // Retain the historical sorting position while making the extraction metadata explicit.
  return stableJson(stockGate ? { ...publicSource, visibility: stockGate } : publicSource);
};

const getSourceProvenance = (
  source: object,
  validationFieldPath: string,
): SourceProvenance | undefined => {
  const provenanceByTarget = provenanceBySource.get(source);
  if (!provenanceByTarget) {
    return undefined;
  }
  return [...provenanceByTarget.entries()]
    .filter(
      ([targetPath]) =>
        validationFieldPath === targetPath || validationFieldPath.startsWith(`${targetPath}.`),
    )
    .toSorted(([left], [right]) => right.length - left.length)[0]?.[1];
};

const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJson(entry)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, unknown> = { ...value };
    const entries = Object.keys(record)
      .toSorted((left, right) => compareStrings(left, right))
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return value === undefined ? "null" : JSON.stringify(value);
};

export { canonicalSourceJson, getSourceProvenance, SourceAccumulator };
export type { SourceProvenance };
