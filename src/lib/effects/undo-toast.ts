import { toast } from "svelte-sonner";

import { recipeDisplayNames } from "#lib/engine/quest-rewards.js";
import plural from "#lib/i18n/catalogs/plural.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { RecipeId } from "#lib/types/tracker-data.js";
import type { QuestState } from "#lib/types/user-progress.js";

/** How many toasts the toaster shows at once; Sonner hides any beyond it until one closes. */
const VISIBLE_TOASTS = 3;

/**
 * The visible undo toasts, oldest first, keyed by the name they undo. An undo replays a toggle or
 * restores a snapshot, so an older toast for the same thing would undo the wrong change: a new toast
 * for a name replaces that name's toast instead of stacking beside it.
 */
const undoToasts = new Map<string, number | string>();

interface QuestToastCopy {
  readonly locale: LocaleCode;
  readonly newlyAdded: readonly RecipeId[];
}

/** The toast copy for a quest toggle that landed on `state`, unlocking `newlyAdded` recipes. */
const questToastMessage = (
  name: string,
  state: QuestState,
  { newlyAdded, locale }: QuestToastCopy,
): string => inLocale(locale, () => formatQuestToast(name, state, { locale, newlyAdded }));

const formatQuestToast = (
  name: string,
  state: QuestState,
  { newlyAdded, locale }: QuestToastCopy,
): string => {
  if (state === "obtained") {
    return `Started “${name}”`;
  }
  if (state === "none") {
    return `Reset “${name}”`;
  }
  if (newlyAdded.length === 1) {
    const [recipe] = recipeDisplayNames([...newlyAdded], locale);
    return `Checked off “${name}” and unlocked “${recipe}”`;
  }
  if (newlyAdded.length > 1) {
    return plural(newlyAdded.length, [
      `Checked off “${name}” and unlocked ${newlyAdded.length} recipe`,
      `Checked off “${name}” and unlocked ${newlyAdded.length} recipes`,
    ]);
  }
  return `Checked off “${name}”`;
};

interface QuestToast extends QuestToastCopy {
  readonly onUndo: () => void;
}

/**
 * Show the undo toast for a quest toggle. It shares the check-off toast's slot, so it replaces
 * whichever undo toast is visible.
 */
const showQuestToast = (
  name: string,
  state: QuestState,
  { newlyAdded, locale, onUndo }: QuestToast,
): void => {
  inLocale(locale, () => {
    showStackedUndoToast(
      `quest:${name}`,
      formatQuestToast(name, state, { locale, newlyAdded }),
      onUndo,
    );
  });
};

/**
 * Show a toast with an "Undo" action for check-off state changes. Toasts for different items
 * stack; a second toast for the same item replaces its first.
 */
const showUndoToast = (itemName: string, completed: boolean, onUndo: () => void): void => {
  const message = completed ? `Checked off “${itemName}”` : `Unchecked “${itemName}”`;
  showStackedUndoToast(`item:${itemName}`, message, onUndo);
};

/** The starter batch keeps its own Undo while the player continues checking things off. */
const showStarterItemsToast = (
  count: number,
  undo: () => void,
  dismiss: () => void,
): (() => void) => {
  const id = toast(`We checked off your starter items (${count})`, {
    cancel: { label: "Undo starter checks", onClick: undo },
    duration: 30_000,
    onAutoClose: dismiss,
    onDismiss: dismiss,
  });
  return () => {
    toast.dismiss(id);
  };
};

/** Dismiss every undo toast and forget them, as a fresh page would. */
const clearUndoToasts = (): void => {
  for (const id of undoToasts.values()) {
    toast.dismiss(id);
  }
  undoToasts.clear();
};

const dismissUndoToast = (key: string, id: number | string): void => {
  toast.dismiss(id);
  undoToasts.delete(key);
};

/**
 * Undo toasts take only the slots other toasts leave free, dropping their oldest to make room,
 * so a stack of undos never hides an error or the starter batch's undo. One always shows.
 */
const makeRoom = (): void => {
  const undoIds = new Set(undoToasts.values());
  const others = toast.getActiveToasts().filter((active) => !undoIds.has(active.id)).length;
  const room = Math.max(1, VISIBLE_TOASTS - others);
  for (const [oldestKey, oldestId] of undoToasts) {
    if (undoToasts.size < room) {
      break;
    }
    dismissUndoToast(oldestKey, oldestId);
  }
};

const showStackedUndoToast = (key: string, message: string, onUndo: () => void): void => {
  // An edit waiting for a tracking lane hasn't happened, so there's nothing to undo yet.
  if (userState.trackingLaneNeeded) {
    return;
  }
  const previous = undoToasts.get(key);
  if (previous !== undefined) {
    dismissUndoToast(key, previous);
  }
  makeRoom();
  const forget = (): void => {
    if (undoToasts.get(key) === id) {
      undoToasts.delete(key);
    }
  };
  const id = toast(message, {
    cancel: {
      label: "Undo",
      onClick: () => {
        forget();
        onUndo();
      },
    },
    duration: 30_000,
    onAutoClose: forget,
    onDismiss: forget,
  });
  undoToasts.set(key, id);
};

export {
  clearUndoToasts,
  questToastMessage,
  showQuestToast,
  showStarterItemsToast,
  showUndoToast,
  VISIBLE_TOASTS,
};
