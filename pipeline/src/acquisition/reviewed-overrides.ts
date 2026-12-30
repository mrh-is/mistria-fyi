import type { Source } from "#lib/types/acquisition.js";
import type { CosmeticId, ItemId } from "#lib/types/tracker-data.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

import { tableAt } from "../data-shapes.js";
import { toItemId } from "../ids.js";
import {
  COSMETIC_OVERRIDES,
  ITEM_SOURCE_REPLACEMENTS,
  getItemOverrides,
} from "../overrides/sources.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { canonicalSourceJson } from "./source-accumulator.js";
import type { SourceAccumulator } from "./source-accumulator.js";

interface OverrideDiagnostic {
  readonly kind: "missing-target" | "obsolete-override";
  readonly message: string;
  readonly namespace: "cosmetics" | "items";
  readonly targetId: string;
}

/** Hand-reviewed sources for acquisition paths the native data doesn't encode. */
interface ReviewedOverrides {
  readonly cosmetics: Readonly<Partial<Record<CosmeticId, readonly Source[]>>>;
  readonly itemReplacements: Readonly<Partial<Record<ItemId, readonly Source[]>>>;
  readonly items: Readonly<Partial<Record<ItemId, readonly Source[]>>>;
}

/** The reviewed overrides for the installed game version. */
const getReviewedOverrides = (fiddle: ParsedGameData): ReviewedOverrides => {
  const misc = tableAt(fiddle, "misc");
  const well = tableAt(misc, "wishing_well");
  const price = well?.low_price;
  if (typeof price !== "number" || !Number.isFinite(price)) {
    throw new TypeError("Missing native misc.wishing_well.low_price for reviewed rewards");
  }
  return {
    cosmetics: COSMETIC_OVERRIDES,
    itemReplacements: ITEM_SOURCE_REPLACEMENTS,
    items: getItemOverrides(price),
  };
};

const applyItemOverride = (
  targetId: ItemId,
  sources: readonly Source[],
  {
    items,
    itemAccumulator,
    diagnostics,
  }: Readonly<{
    diagnostics: Mutable<OverrideDiagnostic[]>;
    itemAccumulator: Stateful<SourceAccumulator<"items">>;
    items: Readonly<Record<string, unknown>>;
  }>,
): void => {
  if (!(targetId in items)) {
    diagnostics.push({
      kind: "missing-target",
      message: `reviewed item override target "${targetId}" not found in item registry`,
      namespace: "items",
      targetId,
    });
    return;
  }

  const applyItemSource = (source: Source): void => {
    const identity = canonicalSourceJson(source);
    const existing = itemAccumulator.get(targetId);
    if (existing.some((candidate) => canonicalSourceJson(candidate) === identity)) {
      diagnostics.push({
        kind: "obsolete-override",
        message: `reviewed item override for "${targetId}" matches an existing native source — remove the override`,
        namespace: "items",
        targetId,
      });
      return;
    }
    itemAccumulator.add(targetId, source, {
      fieldPath: `reviewed-overrides.items.${targetId}`,
      sourcePath: "pipeline/src/overrides/sources.ts",
    });
  };
  for (const source of sources) {
    applyItemSource(source);
  }
};

const matchesNativeSources = (sources: readonly Source[], native: readonly Source[]): boolean =>
  sources.length === native.length &&
  sources.every((source) =>
    native.some((existing) => canonicalSourceJson(existing) === canonicalSourceJson(source)),
  );

const applyItemReplacement = (
  targetId: ItemId,
  sources: readonly Source[],
  {
    items,
    itemAccumulator,
    diagnostics,
  }: Readonly<{
    diagnostics: Mutable<OverrideDiagnostic[]>;
    itemAccumulator: Stateful<SourceAccumulator<"items">>;
    items: Readonly<Record<string, unknown>>;
  }>,
): void => {
  if (!(targetId in items)) {
    diagnostics.push({
      kind: "missing-target",
      message: `reviewed item replacement target "${targetId}" not found in item registry`,
      namespace: "items",
      targetId,
    });
    return;
  }

  if (matchesNativeSources(sources, itemAccumulator.get(targetId))) {
    diagnostics.push({
      kind: "obsolete-override",
      message: `reviewed item replacement for "${targetId}" now matches native sources`,
      namespace: "items",
      targetId,
    });
    return;
  }
  itemAccumulator.replace(targetId, sources, {
    fieldPath: `reviewed-overrides.items.${targetId}`,
    sourcePath: "pipeline/src/overrides/sources.ts",
  });
};

const applyCosmeticOverride = (
  targetId: CosmeticId,
  sources: readonly Source[],
  {
    cosmetics,
    cosmeticAccumulator,
    diagnostics,
  }: Readonly<{
    cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>;
    cosmetics: Readonly<Record<string, unknown>>;
    diagnostics: Mutable<OverrideDiagnostic[]>;
  }>,
): void => {
  if (!(targetId in cosmetics)) {
    diagnostics.push({
      kind: "missing-target",
      message: `reviewed cosmetic override target "${targetId}" not found in cosmetic registry`,
      namespace: "cosmetics",
      targetId,
    });
    return;
  }

  const applyCosmeticSource = (source: Source): void => {
    const identity = canonicalSourceJson(source);
    const existing = cosmeticAccumulator.get(targetId);
    if (existing.some((candidate) => canonicalSourceJson(candidate) === identity)) {
      diagnostics.push({
        kind: "obsolete-override",
        message: `reviewed cosmetic override for "${targetId}" matches an existing native source — remove the override`,
        namespace: "cosmetics",
        targetId,
      });
      return;
    }
    cosmeticAccumulator.add(targetId, source, {
      fieldPath: `reviewed-overrides.cosmetics.${targetId}`,
      sourcePath: "pipeline/src/overrides/sources.ts",
    });
  };
  for (const source of sources) {
    applyCosmeticSource(source);
  }
};

interface ReviewedItemSources {
  readonly itemAccumulator: Stateful<SourceAccumulator<"items">>;
  readonly items: Readonly<Record<string, unknown>>;
}

interface ReviewedCosmeticSources {
  readonly cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>;
  readonly cosmetics: Readonly<Record<string, unknown>>;
}

const applyReviewedOverrides = (
  overrides: ReviewedOverrides,
  { items, itemAccumulator }: ReviewedItemSources,
  { cosmetics, cosmeticAccumulator }: ReviewedCosmeticSources,
): OverrideDiagnostic[] => {
  const diagnostics: OverrideDiagnostic[] = [];

  for (const [targetId, sources] of recordEntries(overrides.items)) {
    applyItemOverride(targetId, sources, { diagnostics, itemAccumulator, items });
  }

  for (const [targetId, sources] of recordEntries(overrides.itemReplacements)) {
    applyItemReplacement(targetId, sources, { diagnostics, itemAccumulator, items });
  }

  for (const [targetId, sources] of recordEntries(overrides.cosmetics)) {
    applyCosmeticOverride(targetId, sources, { cosmeticAccumulator, cosmetics, diagnostics });
  }

  return diagnostics;
};

const DEFAULT_SOURCE: Source = { type: "default" };

const collectDefaultCosmeticSources = (
  cosmetics: Readonly<Record<CosmeticId, { readonly sources: readonly Source[] }>>,
  accumulator: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  for (const [id, cosmetic] of recordEntries(cosmetics)) {
    if (cosmetic.sources.some((src) => src.type === "default")) {
      accumulator.add(id, DEFAULT_SOURCE, {
        fieldPath: `cosmetics.${id}.default_unlocked`,
        sourcePath: "player_assets.toml",
      });
    }
  }
};

const collectStartingInventory = (
  startingInventory: unknown,
  accumulator: Stateful<SourceAccumulator<"items">>,
  items: Readonly<Record<string, unknown>>,
): void => {
  if (Array.isArray(startingInventory)) {
    for (const itemId of startingInventory) {
      if (typeof itemId === "string" && itemId in items) {
        accumulator.add(toItemId(itemId), DEFAULT_SOURCE, {
          fieldPath: `misc.ari_stats.starting_inventory`,
          sourcePath: "misc.toml",
        });
      }
    }
  }
};

// `misc.ari_stats.starting_inventory` and misc.ari_stats.starting_armor provide evidence that
// these items are available from the start of the game.
const collectDefaultItemSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  items: Readonly<Record<string, unknown>>,
): void => {
  const misc = tableAt(fiddle, "misc");
  const ariStats = tableAt(misc, "ari_stats");

  collectStartingInventory(ariStats?.starting_inventory, accumulator, items);

  const startingArmor = tableAt(ariStats, "starting_armor");
  if (startingArmor) {
    for (const [slot, itemId] of Object.entries(startingArmor)) {
      if (typeof itemId === "string" && itemId in items) {
        accumulator.add(toItemId(itemId), DEFAULT_SOURCE, {
          fieldPath: `misc.ari_stats.starting_armor.${slot}`,
          sourcePath: "misc.toml",
        });
      }
    }
  }
};

export {
  COSMETIC_OVERRIDES,
  getItemOverrides,
  ITEM_SOURCE_REPLACEMENTS,
} from "../overrides/sources.js";

export {
  applyReviewedOverrides,
  collectDefaultCosmeticSources,
  collectDefaultItemSources,
  getReviewedOverrides,
};
export type { OverrideDiagnostic, ReviewedOverrides };
