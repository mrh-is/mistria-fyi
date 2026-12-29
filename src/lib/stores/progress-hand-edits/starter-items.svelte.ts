import { addStarterItems, removeStarterItems } from "#lib/engine/progress-edits.js";
import type { FactProvenance } from "#lib/engine/provenance.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { HandEditShell, StarterItemsNotice } from "./contract.js";
import type { EditTracker } from "./tracker.js";

interface StarterItems {
  readonly apply: () => void;
  readonly clear: () => void;
  readonly notice: StarterItemsNotice | undefined;
}

/** Takes back a batch of starter items, except any the player has edited since. */
const removeUnchanged = (
  shell: Stateful<HandEditShell>,
  { commit, track }: EditTracker,
  batch: readonly { readonly key: string; readonly provenance: FactProvenance | undefined }[],
): void => {
  const unchanged = batch.filter(
    ({ key, provenance }) => shell.history.provenance[key] === provenance,
  );
  track(() => {
    commit(
      removeStarterItems(
        shell.state.progress,
        unchanged.map(({ key }) => key),
      ),
    );
  });
};

const createStarterItems = (shell: Stateful<HandEditShell>, tracker: EditTracker): StarterItems => {
  let current = $state.raw<StarterItemsNotice>();

  return {
    apply() {
      const keys = tracker.track(() => {
        const added = addStarterItems(shell.state.progress);
        tracker.commit(added.progress);
        return added.keys;
      });
      if (keys.length === 0) {
        return;
      }
      const batch = keys.map((key) => ({ key, provenance: shell.history.provenance[key] }));
      const notice: StarterItemsNotice = {
        count: keys.length,
        dismiss() {
          if (current === notice) {
            current = undefined;
          }
        },
        undo() {
          if (current === notice) {
            removeUnchanged(shell, tracker, batch);
            notice.dismiss();
          }
        },
      };
      current = notice;
    },
    clear() {
      current = undefined;
    },
    get notice() {
      return current;
    },
  };
};

export { createStarterItems };
export type { StarterItems };
