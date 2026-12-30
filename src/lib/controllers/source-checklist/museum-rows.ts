import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectMuseum } from "#lib/engine/projections/museum.js";
import { userState } from "#lib/stores/user-state.svelte.js";

import type { SourceChecklistDraft } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

const museumRows = (ctx: ProgressContext): SourceChecklistDraft[] =>
  projectMuseum(ctx).rows.map((row) =>
    checklistRow({
      category: "museum",
      completed: row.completed,
      describe: (locale) => ({ name: getName("items", row.id, locale) }),
      entity: trackerData.items[row.id],
      extra: { obtainable: row.obtainable, sprite: row.id },
      id: row.id,
      reportCategory: "museum-item",
      toggle: () => {
        userState.toggleMuseumItem(row.id);
      },
    }),
  );

export { museumRows };
