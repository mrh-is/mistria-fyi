import type { LocaleCode } from "#lib/types/locale.js";
import type { TrackerData } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { ReviewedOverrides } from "../acquisition/reviewed-overrides.js";
import type { PipelineDiagnostics, ReviewedPipelineDiagnostic } from "../diagnostics.js";
import type { ItemIconSpriteIndex } from "../extract/almanac-categories.js";
import type { EntitySpriteCandidates } from "../extract/entity-sprites.js";
import type { VillagerIconSpriteIndex } from "../extract/villagers.js";
import type { Localizer } from "../localize/localize.js";
import type { ItemVariantSet } from "../overrides/item-variants.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

interface AssembleOptions {
  /** Exact diagnostics this run may raise. Defaults to the installed game's reviewed list. */
  readonly reviewedDiagnostics?: readonly ReviewedPipelineDiagnostic[];
  /** Names for same-name almanac rows. Defaults to the installed game's reviewed table. */
  readonly reviewedItemVariants?: readonly ItemVariantSet[];
  /** Hand-reviewed acquisition sources. Defaults to the installed game's reviewed overrides. */
  readonly reviewedOverrides?: ReviewedOverrides;
  readonly version: string;
}

/** One `src/lib/data/locales/<tag>/<category>.json` chunk, for every locale. */
interface LocaleChunk {
  readonly byLocale: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>;
  readonly category: string;
}

interface AssembledTrackerData {
  /** Inputs for the optional sprite-extraction step. */
  readonly entitySpriteCandidates: EntitySpriteCandidates;
  readonly iconSpritesByItemId: ItemIconSpriteIndex;
  readonly iconSpritesByVillagerId: VillagerIconSpriteIndex;
  /** Locale chunks in their staging order. */
  readonly localeChunks: readonly LocaleChunk[];
  readonly trackerData: TrackerData;
}

interface AssemblyContext {
  readonly diagnostics: Stateful<PipelineDiagnostics>;
  readonly fiddle: ParsedGameData;
  readonly localizer: Localizer;
  readonly options: AssembleOptions;
}

export type { AssembledTrackerData, AssembleOptions, AssemblyContext, LocaleChunk };
