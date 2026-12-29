import type { AnimalId, CosmeticId } from "#lib/types/tracker-data.js";

import { toAnimalId, toCosmeticId } from "../ids.js";
import type { PipelineSource as Source } from "./pipeline-source.js";
import { SourceAccumulator } from "./source-accumulator.js";

export class AnimalCosmeticSourceAccumulator {
  readonly #inner = new SourceAccumulator("animalCosmetics");

  add(animalId: AnimalId, cosmeticId: CosmeticId, source: Source): void {
    this.#inner.add(`${animalId}:${cosmeticId}`, source);
  }

  animalCosmeticEntries(): {
    animalId: AnimalId;
    cosmeticId: CosmeticId;
    sources: Source[];
  }[] {
    return this.#inner.entries().map(([key, sources]) => {
      const [animalId, cosmeticId] = key.split(":");
      return {
        animalId: toAnimalId(animalId),
        cosmeticId: toCosmeticId(cosmeticId),
        sources,
      };
    });
  }

  get(animalId: AnimalId, cosmeticId: CosmeticId): Source[] {
    return this.#inner.get(`${animalId}:${cosmeticId}`);
  }
}
