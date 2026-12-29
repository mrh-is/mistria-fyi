import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
import type { CategoryProgress } from "#lib/engine/progress.js";
import { emptyProgress } from "#lib/engine/shelves.js";
import type { Shelf } from "#lib/engine/shelves.js";
import type { SourceSection } from "#lib/presentation/source-groups.js";

type Section = SourceSection<SourceChecklistRow>;

const stateShelf = (state: Section["state"]): Shelf => {
  if (state === "done") {
    return "completed";
  }
  return state === "now" ? "todo" : "notNow";
};

const isInCompletedList = ({
  held,
  section,
  spoilered,
}: Readonly<{
  held: Shelf | undefined;
  section: Pick<Section, "state">;
  spoilered: boolean;
}>): boolean => !spoilered && (held ?? stateShelf(section.state)) === "completed";

const rowShelfOf = ({
  doable,
  entry,
}: Readonly<{ doable: boolean; entry: SourceChecklistRow }>): Shelf => {
  if (entry.completed) {
    return "completed";
  }
  return doable && entry.obtainable ? "todo" : "notNow";
};

/** A source's fraction, with the rest of the shelf counts its header reads. */
const sectionProgress = (section: Section): CategoryProgress | undefined => {
  // Only revealed unobtainable rows: nothing to count, but the section stays for them.
  if (section.total === 0) {
    return undefined;
  }
  const remaining = section.rows.filter(({ entry }) => entry.obtainable && !entry.completed);
  const todo = remaining.filter(({ doable }) => doable).length;
  return {
    ...emptyProgress(),
    completed: section.completed,
    completedShown: section.completed,
    todo,
    total: section.total,
    waiting: remaining.length - todo,
  };
};

export { isInCompletedList, rowShelfOf, sectionProgress, stateShelf };
