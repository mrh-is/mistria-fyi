import { celebrateProgress } from "#lib/controllers/celebration.js";
import { createLeavingSet } from "#lib/controllers/leaving-set.svelte.js";
import type { SectionGrouping } from "#lib/controllers/section-grouping.svelte.js";
import { createSpoilerGuard } from "#lib/controllers/spoiler-guard.svelte.js";
import type { SpoilerGuard } from "#lib/controllers/spoiler-guard.svelte.js";
import { captureUndoFocus, showUndoToast } from "#lib/effects/undo-toast.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { trackerRowDisplay } from "#lib/utils/row-display.js";
import type { TrackerRowDisplay } from "#lib/utils/row-display.js";

/** What a tracker row hands the check-off controller when the player toggles it. */
interface CheckOffRequest<Id, SectionKey> {
  readonly id: Id;
  /** The row’s display name, for the undo toast and the spoiler dialog. */
  readonly name: string;
  /** Sections to celebrate if this check-off finishes them. */
  readonly sectionChecks?: readonly (() => boolean)[];
  /** The section that stays open while the row leaves its shelf. */
  readonly sectionKey: SectionKey;
  /** What reveals the row. The controller derives whether it’s still spoilered from this. */
  readonly visibility: undefined | VisibilityCondition;
}

interface CheckOff<Id, SectionKey> {
  readonly guard: SpoilerGuard;
  /** Whether `id` just completed & is still playing its leave animation. */
  readonly isLeaving: (id: Id) => boolean;
  /** Handle a row's toggle: guard it if spoilered, else toggle, celebrate, offer undo, & leave. */
  readonly onToggle: (request: CheckOffRequest<Id, SectionKey>, covered: boolean) => void;
  /** How the row for `id` presents itself, given what reveals it. */
  readonly rowDisplay: (id: Id, visibility: undefined | VisibilityCondition) => TrackerRowDisplay;
}

interface RowCheckOffOptions {
  /**
   * Play the leave animation when a check-off completes a row. Defaults to true; a page whose rows
   * don’t animate out of their shelf turns it off.
   */
  readonly animateLeaving?: boolean;
  /** A guard the page also uses for other prompts, such as mines’ floor seals. */
  readonly guard?: Stateful<SpoilerGuard>;
}

interface CheckOffOptions<Id, SectionKey> extends RowCheckOffOptions {
  readonly category: CategoryKey;
  readonly grouping: Pick<SectionGrouping<SectionKey>, "hold">;
  readonly isCompleted: (id: Id) => boolean;
  readonly toggle: (id: Id) => void;
}

const isSpoilered = (visibility: undefined | VisibilityCondition): boolean =>
  !isConditionVisible(visibility, userState.progressionState);

interface RowCheckOffAction<Id, Result> {
  readonly category: CategoryKey;
  readonly covered: boolean;
  readonly finish: (result: Result) => boolean;
  readonly hold: () => readonly (() => boolean)[] | undefined;
  readonly id: Id;
  readonly name: string;
  readonly needsGuard: boolean;
  readonly toggle: () => Result;
  readonly visibility: undefined | VisibilityCondition;
}

interface RowCheckOff<Id> {
  readonly guard: SpoilerGuard;
  readonly isLeaving: (id: Id) => boolean;
  readonly run: <Result>(action: RowCheckOffAction<Id, Result>) => void;
}

/** Shared interaction for rows whose progress actions have different undo results. */
const createRowCheckOff = <Id>({
  animateLeaving = true,
  guard = createSpoilerGuard(),
}: RowCheckOffOptions = {}): RowCheckOff<Id> => {
  const leaving = createLeavingSet<Id>();
  return {
    guard,
    isLeaving: (id): boolean => leaving.has(id),
    run<Result>({
      category,
      covered,
      finish,
      hold,
      id,
      name,
      needsGuard,
      toggle,
      visibility,
    }: RowCheckOffAction<Id, Result>): void {
      const perform = () => {
        const sectionChecks = hold();
        const completed = finish(celebrateProgress(category, toggle, sectionChecks));
        if (completed && animateLeaving) {
          leaving.markLeaving(id);
        }
      };
      if (needsGuard) {
        guard.requestGuardedAction(visibility, perform, covered ? undefined : { name });
      } else {
        perform();
      }
    },
  };
};

/** Connects a category’s binary progress toggle to its row display, spoiler guard, & undo toast. */
const createCheckOff = <Id, SectionKey>(
  options: CheckOffOptions<Id, SectionKey>,
): CheckOff<Id, SectionKey> => {
  const checkOff = createRowCheckOff<Id>(options);
  return {
    guard: checkOff.guard,
    isLeaving: checkOff.isLeaving,
    onToggle(request, covered): void {
      const { id, name, sectionChecks, sectionKey, visibility } = request;
      const focus = captureUndoFocus();
      checkOff.run({
        category: options.category,
        covered,
        finish: () => {
          const completed = options.isCompleted(id);
          showUndoToast(name, completed, {
            covered,
            focus,
            onUndo: () => {
              options.toggle(id);
            },
          });
          return completed;
        },
        hold: () => {
          options.grouping.hold(sectionKey);
          return sectionChecks;
        },
        id,
        name,
        needsGuard: isSpoilered(visibility) && !options.isCompleted(id),
        toggle: () => {
          options.toggle(id);
        },
        visibility,
      });
    },
    rowDisplay: (id, visibility) =>
      trackerRowDisplay({
        completed: options.isCompleted(id),
        leaving: checkOff.isLeaving(id),
        spoilered: isSpoilered(visibility),
      }),
  };
};

export { createCheckOff, createRowCheckOff };
export type { CheckOff, CheckOffRequest };
