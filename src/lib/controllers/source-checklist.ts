import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import type { SourceGroupRow } from "#lib/presentation/source-groups.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { recordEntries } from "#lib/utils/record.js";

import { almanacRows } from "./source-checklist/almanac-rows.js";
import { animalRows } from "./source-checklist/animal-rows.js";
import type { SourceChecklistDraft, SourceChecklistRow } from "./source-checklist/checklist-row.js";
import { checklistRow } from "./source-checklist/checklist-row.js";
import { museumRows } from "./source-checklist/museum-rows.js";
import { questRows, unnamedQuestRows } from "./source-checklist/quest-rows.js";
import { recipeRows } from "./source-checklist/recipe-rows.js";

const cosmeticRows = (ctx: ProgressContext): SourceChecklistDraft[] =>
  recordEntries(trackerData.cosmetics).map(([id, cosmetic]) =>
    checklistRow({
      category: "cosmetics",
      completed: ctx.progress.cosmetics.has(id),
      describe: (locale) => ({ name: getName("cosmetics", id, locale) }),
      entity: cosmetic,
      id,
      reportCategory: "cosmetic",
      toggle: () => {
        userState.toggleCosmetic(id);
      },
    }),
  );

const spellRows = (ctx: ProgressContext): SourceChecklistDraft[] =>
  recordEntries(trackerData.mines.spells).map(([id, spell]) =>
    checklistRow({
      category: "mines",
      completed: ctx.progress.spells.has(id),
      describe: (locale) => ({ name: getName("spells", id, locale) }),
      entity: spell,
      id,
      reportCategory: "spell",
      toggle: () => {
        userState.toggleSpell(id);
      },
    }),
  );

const collectRows = (
  ctx: ProgressContext,
  quests: readonly SourceChecklistDraft[],
  showSpoilers: boolean,
): SourceChecklistDraft[] => {
  const rows = [
    ...almanacRows(ctx, showSpoilers),
    ...museumRows(ctx),
    ...recipeRows(ctx),
    ...cosmeticRows(ctx),
    ...animalRows(ctx, showSpoilers),
    ...quests,
    ...spellRows(ctx),
  ];
  // Museum membership can repeat, but its donation is one completion fact.
  return [...new Map(rows.map((row) => [row.key, row])).values()];
};

interface SourceChecklistOptions {
  /** Keeps one category's rows, as its own page lists them. */
  readonly category?: CategoryKey;
  /** Leaves rows out before their names are read. */
  readonly includes?: (
    row: Pick<SourceChecklistRow, "id" | "reportCategory"> & SourceGroupRow,
  ) => boolean;
  /** Decides each row's spoiler mask. Availability never reads it. */
  readonly showSpoilers?: boolean;
}

const describeRow = (
  { describe, ...row }: SourceChecklistDraft,
  locale: LocaleCode,
): SourceChecklistRow => ({ ...row, ...describe(locale) });

const buildSourceChecklist = (
  ctx: ProgressContext,
  locale: LocaleCode,
  { category, includes = () => true, showSpoilers = false }: SourceChecklistOptions = {},
): SourceChecklistRow[] => {
  const quests =
    category === undefined || category === "quests"
      ? questRows(ctx, locale, { questCategory: category === "quests" })
      : [];
  return collectRows(ctx, quests, showSpoilers)
    .filter((row) => (category === undefined || row.category === category) && includes(row))
    .map((draft) => describeRow(draft, locale));
};

/** Home needs the same facts & placements without loading item names or acquisition messages. */
const projectSourceChecklist = (ctx: ProgressContext): SourceGroupRow[] =>
  collectRows(ctx, unnamedQuestRows(ctx), false);

export { buildSourceChecklist, projectSourceChecklist };
