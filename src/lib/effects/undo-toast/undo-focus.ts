import { tick } from "svelte";

import { hasText } from "#lib/utils/has-text.js";

/** Where the player was when they made a change, so undoing it can put them back. */
interface UndoFocus {
  readonly element: HTMLElement;
  readonly fact?: string;
  /** The place or section holding the row, since a fact can appear under several places. */
  readonly section?: Element;
}

/** Capture before a spoiler prompt takes focus away from the row. */
const captureUndoFocus = (): undefined | UndoFocus => {
  if (typeof document === "undefined") {
    return undefined;
  }
  const element = document.activeElement;
  if (!(element instanceof HTMLElement) || element === document.body) {
    return undefined;
  }
  return {
    element,
    fact: element.closest<HTMLElement>("[data-ledger-fact]")?.dataset.ledgerFact,
    section: element.closest("section") ?? undefined,
  };
};

const visibleCheckbox = (scope: Document | Element, fact: string): HTMLElement | undefined =>
  [
    ...scope.querySelectorAll<HTMLElement>(
      `[data-ledger-fact="${CSS.escape(fact)}"] .tracker-checkbox`,
    ),
  ].find((candidate) => candidate.checkVisibility());

/** Prefer the copy in the reader's place. Another place's copy may be off-screen, so scroll to it. */
const focusFact = (fact: string, section: Element | undefined): void => {
  const nearby = section?.isConnected === true ? visibleCheckbox(section, fact) : undefined;
  (nearby ?? visibleCheckbox(document, fact))?.focus();
};

const focusAfterUndo = async (
  { element, fact, section }: Readonly<UndoFocus>,
  action: Element,
): Promise<void> => {
  await tick();
  if (document.activeElement !== action && document.activeElement !== document.body) {
    return;
  }
  if (element.isConnected && element.checkVisibility()) {
    element.focus({ preventScroll: true });
  } else if (hasText(fact)) {
    focusFact(fact, section);
  }
};

/** Call before an undo runs; the result restores focus if a toast's own button held it. */
const undoFocusRestorer = (focus: undefined | UndoFocus): (() => void) => {
  const action = typeof document === "undefined" ? undefined : document.activeElement;
  return () => {
    if (focus && action?.closest("[data-sonner-toast]")) {
      void focusAfterUndo(focus, action);
    }
  };
};

export { captureUndoFocus, undoFocusRestorer };
export type { UndoFocus };
