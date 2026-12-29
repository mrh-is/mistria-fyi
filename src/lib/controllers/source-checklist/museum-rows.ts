import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectMuseum } from "#lib/engine/projections/museum.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";

import type { SourceChecklistRow } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

const museumRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] =>
  projectMuseum(ctx).rows.map((row) =>
    checklistRow({
      category: "museum",
      completed: row.completed,
      entity: trackerData.items[row.id],
      extra: { obtainable: row.obtainable },
      id: row.id,
      name: getName("items", row.id, locale),
      reportCategory: "museum-item",
      toggle: () => {
        userState.toggleMuseumItem(row.id);
      },
    }),
  );

export { museumRows };
