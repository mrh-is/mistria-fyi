import { SEASONS } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { expectOneOf, tableAt, tablesIn } from "../../data-shapes.js";
import { PipelineDiagnostics } from "../../diagnostics.js";
import { toCosmeticId, toPerkId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { collectBugSources } from "./bug-sources.js";
import {
  collectAnimalProductSources,
  collectCropSources,
  collectTreeSources,
} from "./farm-sources.js";
import { collectFishSources } from "./fish-sources.js";
import { collectForageSources, collectMineForageableSources } from "./forage-sources.js";
import { collectMonsterDropSources } from "./monster-sources.js";
import {
  collectMistSightSources,
  collectPumpkinPatchSources,
} from "./perk-and-festival-sources.js";

const collectEnvironmentSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  diagnostics: Stateful<PipelineDiagnostics>,
): void => {
  collectFishSources(fiddle, accumulator);
  collectBugSources(fiddle, accumulator);
  collectForageSources(fiddle, accumulator);
  collectMineForageableSources(fiddle, accumulator, diagnostics);
  collectCropSources(fiddle, accumulator);
  collectTreeSources(fiddle, accumulator);
};

interface NaturalSourceContext {
  readonly cosmeticAccumulator?: Stateful<SourceAccumulator<"cosmetics">>;
  readonly petCosmeticAccumulator?: Stateful<SourceAccumulator<"petCosmetics">>;
  readonly sharedDiagnostics?: Stateful<PipelineDiagnostics>;
}

const collectNaturalSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  { cosmeticAccumulator, petCosmeticAccumulator, sharedDiagnostics }: NaturalSourceContext = {},
): void => {
  const diagnostics = sharedDiagnostics ?? new PipelineDiagnostics();
  collectEnvironmentSources(fiddle, accumulator, diagnostics);
  collectMonsterDropSources(fiddle, { accumulator, cosmeticAccumulator, petCosmeticAccumulator });
  collectAnimalProductSources(fiddle, accumulator);
  collectEarthlyEssenceCosmeticSources(fiddle, cosmeticAccumulator);
  collectMistSightSources(fiddle, accumulator, cosmeticAccumulator);
  collectPumpkinPatchSources(fiddle, accumulator);
  if (!sharedDiagnostics) {
    diagnostics.validate();
  }
};

const collectEarthlyEssenceCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator?: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  if (!cosmeticAccumulator) {
    return;
  }

  const misc = tableAt(fiddle, "misc");
  const earthlyEssence = tableAt(misc, "earthly_essence");
  if (!earthlyEssence) {
    return;
  }

  for (const [season, entries] of Object.entries(earthlyEssence)) {
    for (const entry of tablesIn(entries)) {
      if (entry.item_id === "cosmetic" && typeof entry.inner_data === "string") {
        cosmeticAccumulator.add(toCosmeticId(entry.inner_data), {
          activity: "crop_harvest" as const,
          availability: {
            seasons: [expectOneOf(SEASONS, season, "misc.earthly_essence season")],
            type: "season" as const,
          },
          perkId: toPerkId("earthly_essence"),
          type: "perk_drop",
        });
      }
    }
  }
};

export { collectNaturalSources };
