import { editProvenance } from "#lib/engine/progress-edits.js";
import { editPlaytime } from "#lib/engine/provenance.js";
import type { FactProvenance } from "#lib/engine/provenance.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { ProgressShell } from "../progress-shell.svelte.js";
import type { HandEditShell } from "./contract.js";

/** Records what an edit changed, clearing the resolution of any fact set by hand. */
const recordProvenance = (
  history: ProgressShell["history"],
  changes: readonly (readonly [string, FactProvenance])[],
): void => {
  for (const [key, provenance] of changes) {
    history.provenance[key] = provenance;
    if (provenance.source === "manual" && Object.hasOwn(history.resolutions, key)) {
      const { [key]: _cleared, ...kept } = history.resolutions;
      history.resolutions = kept;
    }
  }
};

interface EditTracker {
  readonly commit: (next: ProgressState) => void;
  /** Runs an edit & records its provenance. Nested edits share the outermost one's diff. */
  readonly track: <Value>(run: () => Value, primary?: string) => Value;
  readonly tracking: boolean;
}

const createEditTracker = (shell: Stateful<HandEditShell>): EditTracker => {
  let tracking = false;

  const runTracked = <Value>(run: () => Value): Value => {
    tracking = true;
    try {
      return run();
    } finally {
      tracking = false;
    }
  };

  return {
    commit(next) {
      // Pending writes use this object's identity to recognize edits to their current base.
      Object.assign(shell.state.progress, next);
    },
    track(run, primary) {
      if (tracking) {
        return run();
      }
      const before = shell.facts;
      const playtime = editPlaytime(shell.history);
      const result = runTracked(run);
      const { facts, history } = shell;
      recordProvenance(
        history,
        editProvenance(history, { after: facts, before }, { playtime, primary }),
      );
      return result;
    },
    get tracking() {
      return tracking;
    },
  };
};

export { createEditTracker };
export type { EditTracker };
