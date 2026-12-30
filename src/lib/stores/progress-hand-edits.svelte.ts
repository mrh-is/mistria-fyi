import type { Stateful } from "#lib/utils/mutable.js";

import {
  createAnimalActions,
  createChoiceActions,
  createCollectionActions,
  createLevelActions,
  createQuestActions,
} from "./progress-hand-edits/actions.js";
import type {
  HandEdit,
  HandEditShell,
  HandEdits,
  ManualEdit,
  MeterEdit,
  StarterItemsNotice,
} from "./progress-hand-edits/contract.js";
import type { StarterItems } from "./progress-hand-edits/starter-items.svelte.js";
import { createStarterItems } from "./progress-hand-edits/starter-items.svelte.js";
import type { EditTracker } from "./progress-hand-edits/tracker.js";
import { createEditTracker } from "./progress-hand-edits/tracker.js";

interface HandEditGate extends Omit<HandEdits, "actions" | "clearStarterItems"> {
  readonly handEdit: HandEdit;
}

/** Whether nothing has been tracked or imported, & no sync lane chosen. */
const isUntouched = (shell: Stateful<HandEditShell>): boolean =>
  !shell.local.syncLane &&
  !shell.state.lastImport &&
  shell.facts.size === 0 &&
  Object.keys(shell.history.provenance).length === 0;

/** Whether an edit must wait for the player to choose how to track. */
const awaitsLane = ({ local, persistence }: Stateful<HandEditShell>): boolean =>
  persistence.ready && !local.syncLane && local.trackingLane === undefined;

/** Holds the first edit until a tracking lane is chosen. Nested edits share one provenance diff. */
const createHandEditGate = (
  shell: Stateful<HandEditShell>,
  tracker: EditTracker,
  starterItems: StarterItems,
): HandEditGate => {
  let pendingHandEdit = $state.raw<(() => void) | undefined>();
  let choosingSync = $state(false);

  const canStartTrackingByHand = $derived(isUntouched(shell));

  const apply: HandEdit = (run, { addDefaults = true, onApplied, primary } = {}) => {
    const starting = addDefaults && !tracker.tracking && canStartTrackingByHand;
    const result = tracker.track(run, primary);
    if (starting && shell.facts.size > 0) {
      starterItems.apply();
    }
    onApplied?.(result);
    return result;
  };

  return {
    get canStartTrackingByHand() {
      return canStartTrackingByHand;
    },
    chooseSync() {
      choosingSync = true;
    },
    handEdit(run, options) {
      if (!tracker.tracking && awaitsLane(shell)) {
        choosingSync = false;
        pendingHandEdit = () => {
          apply(run, options);
        };
        return;
      }
      return apply(run, options);
    },
    get laneChoiceNeeded() {
      return pendingHandEdit !== undefined && !choosingSync;
    },
    takePendingHandEdit() {
      const pending = pendingHandEdit;
      pendingHandEdit = undefined;
      choosingSync = false;
      return pending;
    },
  };
};

const createMeterEdit =
  (
    shell: Stateful<HandEditShell>,
    tracker: EditTracker,
    { handEdit }: Pick<ReturnType<typeof createHandEditGate>, "handEdit">,
  ): MeterEdit =>
  ({ key, read }, edit, onApplied) => {
    handEdit(
      () => {
        const before = read(shell.state.progress);
        tracker.commit(edit(shell.state.progress));
        return before;
      },
      {
        onApplied(before) {
          const after = read(shell.state.progress);
          if (before !== after) {
            onApplied?.(before, after);
          }
        },
        primary: key,
      },
    );
  };

export const createHandEdits = (shell: Stateful<HandEditShell>): HandEdits => {
  const tracker = createEditTracker(shell);
  const starterItems = createStarterItems(shell, tracker);
  const gate = createHandEditGate(shell, tracker, starterItems);
  const manual: ManualEdit = (key, edit) => {
    gate.handEdit(
      () => {
        tracker.commit(edit(shell.state.progress));
      },
      { primary: key },
    );
  };

  return {
    actions: {
      ...createAnimalActions(shell, manual),
      ...createCollectionActions(shell, manual),
      ...createChoiceActions(manual),
      ...createLevelActions(createMeterEdit(shell, tracker, gate)),
      ...createQuestActions(shell, tracker.commit, gate.handEdit),
      markDefaultUnlocksComplete() {
        if (gate.canStartTrackingByHand) {
          starterItems.apply();
        }
      },
      /** Record the net change of a prerequisite batch as inferred. */
      recordInferred(mutations: () => void) {
        gate.handEdit(mutations);
      },
      get starterItems(): Readonly<StarterItemsNotice> | undefined {
        return starterItems.notice;
      },
    },
    get canStartTrackingByHand() {
      return gate.canStartTrackingByHand;
    },
    chooseSync: gate.chooseSync,
    clearStarterItems: starterItems.clear,
    get laneChoiceNeeded() {
      return gate.laneChoiceNeeded;
    },
    takePendingHandEdit: gate.takePendingHandEdit,
  };
};
