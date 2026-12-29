import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { recordEntries } from "#lib/utils/record.js";

import { almanacRows } from "./source-checklist/almanac-rows.js";
import { animalRows } from "./source-checklist/animal-rows.js";
import type { SourceChecklistRow } from "./source-checklist/checklist-row.js";
import { checklistRow } from "./source-checklist/checklist-row.js";
import { museumRows } from "./source-checklist/museum-rows.js";
import { questRows } from "./source-checklist/quest-rows.js";
import { recipeRows } from "./source-checklist/recipe-rows.js";

const cosmeticRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] =>
  recordEntries(trackerData.cosmetics).map(([id, cosmetic]) =>
    checklistRow({
      category: "cosmetics",
      completed: ctx.progress.cosmetics.has(id),
      entity: cosmetic,
      id,
      name: getName("cosmetics", id, locale),
      reportCategory: "cosmetic",
      toggle: () => {
        userState.toggleCosmetic(id);
      },
    }),
  );

const spellRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] =>
  recordEntries(trackerData.mines.spells).map(([id, spell]) =>
    checklistRow({
      category: "mines",
      completed: ctx.progress.spells.has(id),
      entity: spell,
      id,
      name: getName("spells", id, locale),
      reportCategory: "spell",
      toggle: () => {
        userState.toggleSpell(id);
      },
    }),
  );

const buildSourceChecklist = (
  ctx: ProgressContext,
  locale: LocaleCode,
  /** Reveals spoilered sections and rows. Availability never reads it. */
  showSpoilers = false,
): SourceChecklistRow[] => {
  const rows = [
    ...almanacRows(ctx, locale, showSpoilers),
    ...museumRows(ctx, locale),
    ...recipeRows(ctx, locale),
    ...cosmeticRows(ctx, locale),
    ...animalRows(ctx, locale, showSpoilers),
    ...questRows(ctx, locale),
    ...spellRows(ctx, locale),
  ];
  // Museum membership can repeat, but its donation is one completion fact.
  return [...new Map(rows.map((row) => [row.key, row])).values()];
};

export { buildSourceChecklist };
