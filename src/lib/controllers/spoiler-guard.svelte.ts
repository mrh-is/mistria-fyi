import { trackerData } from "#lib/data/index.js";
import { planConditionMutations } from "#lib/engine/visibility/condition-mutations.js";
import type { ConditionMutation } from "#lib/engine/visibility/condition-mutations.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

/**
 * What the dialog is asking about: a revealed item by name, or a mine floor past an unbroken seal.
 * Absent means an item whose name is still behind its spoiler cover.
 */
type GuardSubject = { readonly floor: number } | { readonly name: string };

interface SpoilerGuard {
  readonly cancel: () => void;
  readonly condition: undefined | VisibilityCondition;
  open: boolean;
  /** Run the pending action without changing progress. */
  readonly proceed: () => void;
  /** Satisfy the pending condition in the user's progress, then run the pending action. */
  readonly proceedAndRecordPrerequisites: () => void;
  /** Hold `action` and open the confirmation dialog for `forCondition`, about `subject`. */
  readonly requestGuardedAction: (
    forCondition: undefined | VisibilityCondition,
    action: () => void,
    subject?: GuardSubject,
  ) => void;
  /** What the pending dialog asks about, or `undefined` for a covered item. */
  readonly subject: GuardSubject | undefined;
}

type MutationByType = { readonly [Type in ConditionMutation as Type["type"]]: Type };

/** How each fact a condition needs is recorded. */
const MUTATION_RECORDERS: {
  [Type in keyof MutationByType]: (mutation: MutationByType[Type]) => void;
} = {
  hasUpperFloor: () => {
    userState.setHasUpperFloor(true);
  },
  heartLevel: ({ level, villagerId }) => {
    userState.setHeartLevel(villagerId, level);
  },
  married: ({ villagerId }) => {
    userState.setVillagerRelationship(villagerId, "married");
  },
  mineFloor: ({ floor }) => {
    userState.setMineFloor(floor);
  },
  perkUnlocked: ({ perkId }) => {
    if (!userState.state.progress.unlockedPerks.has(perkId)) {
      userState.togglePerk(perkId);
    }
  },
  questCompleted: ({ questId }) => {
    userState.setQuestState(questId, "completed");
  },
  reachedSeason: ({ season }) => {
    userState.setReachedSeason(season);
  },
  renownLevel: ({ level }) => {
    userState.setRenown(level);
  },
  skillLevel: ({ level, skillId }) => {
    userState.setSkillLevel(skillId, level);
  },
};

const recordMutation = <Type extends keyof MutationByType>(
  type: Type,
  mutation: MutationByType[Type],
): void => {
  MUTATION_RECORDERS[type](mutation);
};

const recordPrerequisites = (needed: VisibilityCondition): void => {
  const mutations = planConditionMutations(needed, userState.state.progress, trackerData);
  // The player asked for the prerequisites, not each fact, so every change is `inferred`.
  userState.recordInferred(() => {
    for (const mutation of mutations) {
      recordMutation(mutation.type, mutation);
    }
  });
};

const createSpoilerGuard = (): SpoilerGuard => {
  let open = $state(false);
  let condition = $state<VisibilityCondition>();
  // Kept after the dialog closes, so its wording doesn't change during the closing animation.
  let subject = $state<GuardSubject>();
  let pendingAction: (() => void) | undefined;

  const close = (): void => {
    open = false;
    condition = undefined;
    pendingAction = undefined;
  };
  return {
    cancel: close,
    get condition(): undefined | VisibilityCondition {
      return condition;
    },
    get open(): boolean {
      return open;
    },
    set open(value: boolean) {
      open = value;
    },
    proceed(): void {
      pendingAction?.();
      close();
    },
    proceedAndRecordPrerequisites(): void {
      if (condition) {
        recordPrerequisites(condition);
      }
      pendingAction?.();
      close();
    },
    requestGuardedAction(
      forCondition: undefined | VisibilityCondition,
      action: () => void,
      forSubject?: GuardSubject,
    ): void {
      condition = forCondition ?? undefined;
      subject = forSubject;
      pendingAction = action;
      open = true;
    },
    get subject(): GuardSubject | undefined {
      return subject;
    },
  };
};

export { createSpoilerGuard };
export type { GuardSubject, SpoilerGuard };
