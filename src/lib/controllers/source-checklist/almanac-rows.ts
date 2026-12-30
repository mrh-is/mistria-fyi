import { getAlmanacEntryVariant } from "#lib/data/item-variants.js";
import { getAlmanacEntryNames } from "#lib/data/names.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectAlmanac } from "#lib/engine/projections/almanac.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { hasText } from "#lib/utils/has-text.js";

import type { SourceChecklistDraft } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

const almanacRows = (ctx: ProgressContext, showSpoilers: boolean): SourceChecklistDraft[] =>
  projectAlmanac(ctx, {
    progressionState: { ...ctx.progressionState, showSpoilers },
  }).rows.map((row) =>
    checklistRow({
      category: "almanac",
      completed: row.completed,
      describe: (locale) => {
        const names = getAlmanacEntryNames(row.entry, locale);
        const variant = getAlmanacEntryVariant(row.entry, locale);
        return {
          name: names[0],
          searchNames: names,
          ...(hasText(variant) ? { searchTerms: [variant], subtitle: variant } : {}),
        };
      },
      entity: { sources: row.sources, visibility: row.item.visibility },
      extra: {
        obtainable: row.obtainable,
        sprite: row.canonicalId,
      },
      id: row.canonicalId,
      reportCategory: "almanac-item",
      toggle: () => {
        userState.toggleAlmanacItem(row.canonicalId);
      },
    }),
  );

export { almanacRows };
