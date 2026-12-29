import { getAlmanacEntryVariant } from "#lib/data/item-variants.js";
import { getAlmanacEntryNames } from "#lib/data/names.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectAlmanac } from "#lib/engine/projections/almanac.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { hasText } from "#lib/utils/has-text.js";

import type { SourceChecklistRow } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

const almanacRows = (
  ctx: ProgressContext,
  locale: LocaleCode,
  showSpoilers: boolean,
): SourceChecklistRow[] =>
  projectAlmanac(ctx, {
    progressionState: { ...ctx.progressionState, showSpoilers },
  }).rows.map((row) => {
    const names = getAlmanacEntryNames(row.entry, locale);
    const variant = getAlmanacEntryVariant(row.entry, locale);
    return checklistRow({
      category: "almanac",
      completed: row.completed,
      entity: { sources: row.sources, visibility: row.item.visibility },
      extra: {
        obtainable: row.obtainable,
        searchNames: names,
        ...(hasText(variant) ? { searchTerms: [variant], subtitle: variant } : {}),
      },
      id: row.canonicalId,
      name: names[0],
      reportCategory: "almanac-item",
      toggle: () => {
        userState.toggleAlmanacItem(row.canonicalId);
      },
    });
  });

export { almanacRows };
