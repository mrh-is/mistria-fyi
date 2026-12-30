import { toast } from "svelte-sonner";

import { recipeDisplayNames } from "#lib/engine/quest-rewards.js";
import plural from "#lib/i18n/catalogs/plural.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { RecipeId } from "#lib/types/tracker-data.js";
import type { QuestState } from "#lib/types/user-progress.js";
import { formatNumber } from "#lib/utils/format.js";

import { captureUndoFocus, undoFocusRestorer } from "./undo-toast/undo-focus.js";
import type { UndoFocus } from "./undo-toast/undo-focus.js";

/** How many toasts the toaster shows at once; Sonner hides any beyond it until one closes. */
const VISIBLE_TOASTS = 3;

/**
 * The visible undo toasts, oldest first, keyed by the name they undo. An undo replays a toggle or
 * restores a snapshot, so an older toast for the same thing would undo the wrong change: a new toast
 * for a name replaces that name's toast instead of stacking beside it.
 */
const undoToasts = new Map<string, number | string>();

/** The last change to each meter, so quick successive steps share one undo. */
const meterEdits = new Map<string, { after: number; before: number; time: number }>();
const METER_UNDO_WINDOW_MS = 1500;

interface QuestToastCopy {
  /** The row's name is still behind its spoiler cover, so the toast names neither it nor its rewards. */
  readonly covered?: boolean;
  readonly locale: LocaleCode;
  readonly newlyAdded: readonly RecipeId[];
}

/** The toast copy for a quest toggle that landed on `state`, unlocking `newlyAdded` recipes. */
const questToastMessage = (name: string, state: QuestState, copy: QuestToastCopy): string =>
  inLocale(copy.locale, () => formatQuestToast(name, state, copy));

const formatCoveredQuestToast = (state: QuestState): string => {
  if (state === "obtained") {
    return "Started a spoilered quest";
  }
  return state === "none" ? "Reset a spoilered quest" : "Checked off a spoilered quest";
};

const formatQuestToast = (
  name: string,
  state: QuestState,
  { covered = false, newlyAdded, locale }: QuestToastCopy,
): string => {
  if (covered) {
    return formatCoveredQuestToast(state);
  }
  if (state !== "completed") {
    return state === "obtained" ? `Started “${name}”` : `Reset “${name}”`;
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

interface UndoAction {
  /** Where to return focus after the undo; by default, where it is now. */
  readonly focus?: UndoFocus;
  readonly onUndo: () => void;
}

type QuestToast = QuestToastCopy & UndoAction;

/**
 * Show the undo toast for a quest toggle. It shares the check-off toast's slot, so it replaces
 * whichever undo toast is visible.
 */
const showQuestToast = (
  name: string,
  state: QuestState,
  { focus = captureUndoFocus(), onUndo, ...copy }: QuestToast,
): void => {
  inLocale(copy.locale, () => {
    showStackedUndoToast(`quest:${name}`, formatQuestToast(name, state, copy), { focus, onUndo });
  });
};

interface ItemToast extends UndoAction {
  /** The row's name is still behind its spoiler cover, so the toast mustn't reveal it. */
  readonly covered?: boolean;
}

/**
 * Show a toast with an "Undo" action for check-off state changes. Toasts for different items
 * stack; a second toast for the same item replaces its first.
 */
const showUndoToast = (
  itemName: string,
  completed: boolean,
  { covered = false, focus = captureUndoFocus(), onUndo }: ItemToast,
): void => {
  showStackedUndoToast(`item:${itemName}`, undoMessage(itemName, completed, covered), {
    focus,
    onUndo,
  });
};

const undoMessage = (itemName: string, completed: boolean, covered: boolean): string => {
  if (covered) {
    return completed ? "Checked off a spoilered item" : "Unchecked a spoilered item";
  }
  return completed ? `Checked off “${itemName}”` : `Unchecked “${itemName}”`;
};

interface MeterChange {
  readonly after: number;
  readonly before: number;
  readonly formatMessage?: (before: number, after: number) => string;
  readonly id: string;
  readonly locale: LocaleCode;
  readonly name: string;
  readonly undo: (value: number) => void;
}

/** The value a meter's undo returns to: where a quick run of changes began. */
const meterStart = (key: string, before: number, time: number): number => {
  const previous = meterEdits.get(key);
  return undoToasts.has(key) &&
    previous?.after === before &&
    time - previous.time <= METER_UNDO_WINDOW_MS
    ? previous.before
    : before;
};

/** Combine successive changes to one meter into the shell's existing undo surface. */
const showMeterUndo = (
  { after, before, formatMessage, id, locale, name, undo }: MeterChange,
  focus = captureUndoFocus(),
): void => {
  const key = `meter:${id}`;
  const time = Date.now();
  const first = meterStart(key, before, time);
  if (first === after) {
    dismissPrevious(key);
    meterEdits.delete(key);
    return;
  }
  const edit = { after, before: first, time };
  meterEdits.set(key, edit);
  inLocale(locale, () => {
    showStackedUndoToast(key, formatMessage?.(first, after) ?? `${name}: ${first} → ${after}`, {
      focus,
      onClose() {
        if (meterEdits.get(key) === edit) {
          meterEdits.delete(key);
        }
      },
      onUndo() {
        undo(first);
      },
    });
  });
};

const formatMineFloorUndo = (
  name: string,
  { from, to }: Readonly<{ from: number; to: number }>,
  locale: LocaleCode,
): string => {
  const start = formatNumber(from, locale);
  const end = formatNumber(to, locale);
  return `${name}: ${start} → ${end} floors`;
};

/** Start with the focus and finish with the actual committed value, even after lane selection. */
const captureVerticalMeterUndo = (
  field: "mineFloor" | "renown",
  name: string,
  locale: LocaleCode,
): ((before: number, after: number) => void) => {
  const focus = captureUndoFocus();
  const set = field === "mineFloor" ? userState.setMineFloor : userState.setRenown;
  const formatMessage =
    field === "mineFloor"
      ? (from: number, to: number) => formatMineFloorUndo(name, { from, to }, locale)
      : undefined;
  return (before, after) => {
    const provenance = userState.provenanceOf(field);
    const undo = (value: number): void => {
      if (
        userState.state.progress[field] === after &&
        userState.provenanceOf(field) === provenance
      ) {
        set(value);
      }
    };
    showMeterUndo({ after, before, formatMessage, id: field, locale, name, undo }, focus);
  };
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
  meterEdits.clear();
};

const dismissUndoToast = (key: string, id: number | string): void => {
  toast.dismiss(id);
  undoToasts.delete(key);
};

const dismissPrevious = (key: string): void => {
  const previous = undoToasts.get(key);
  if (previous !== undefined) {
    dismissUndoToast(key, previous);
  }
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
    meterEdits.delete(oldestKey);
  }
};

interface StackedUndo extends UndoAction {
  readonly onClose?: () => void;
}

const showStackedUndoToast = (
  key: string,
  message: string,
  { focus, onClose, onUndo }: StackedUndo,
): void => {
  // An edit waiting for a tracking lane hasn't happened, so there's nothing to undo yet.
  if (userState.trackingLaneNeeded) {
    return;
  }
  dismissPrevious(key);
  makeRoom();
  const forget = (): void => {
    if (undoToasts.get(key) === id) {
      undoToasts.delete(key);
    }
    onClose?.();
  };
  const id = toast(message, {
    cancel: {
      label: "Undo",
      onClick: () => {
        const restoreFocus = undoFocusRestorer(focus);
        forget();
        onUndo();
        restoreFocus();
      },
    },
    duration: 30_000,
    onAutoClose: forget,
    onDismiss: forget,
  });
  undoToasts.set(key, id);
};

export {
  captureVerticalMeterUndo,
  clearUndoToasts,
  questToastMessage,
  showMeterUndo,
  showQuestToast,
  showStarterItemsToast,
  showUndoToast,
  VISIBLE_TOASTS,
};
export { captureUndoFocus } from "./undo-toast/undo-focus.js";
