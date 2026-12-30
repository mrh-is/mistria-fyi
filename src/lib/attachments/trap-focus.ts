import type { Attachment } from "svelte/attachments";

const FOCUSABLE_SELECTOR = "a[href], button, textarea, input, select, [tabindex]";
const traps: HTMLElement[] = [];

const canFocus = (element: HTMLElement): boolean => {
  if (
    element.tabIndex < 0 ||
    element.matches(":disabled") ||
    element.closest("[hidden], [inert]")
  ) {
    return false;
  }
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
  }
  return true;
};

/** Whether focus is in a modal dialog opened over the panel, like a tag dialog, which traps its own. */
const isInOtherDialog = (element: HTMLElement, activeElement: Element | null): boolean =>
  activeElement !== null &&
  !element.contains(activeElement) &&
  activeElement.closest('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;

/** Wraps Tab from the last control to the first, & Shift+Tab from the first to the last. */
const wrapTab = (event: KeyboardEvent, element: HTMLElement): void => {
  const { activeElement } = document;
  if (isInOtherDialog(element, activeElement)) {
    return;
  }
  const focusable = [...element.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (candidate) => canFocus(candidate),
  );
  const [from, to] = event.shiftKey
    ? [focusable.at(0), focusable.at(-1)]
    : [focusable.at(-1), focusable.at(0)];
  if (!from || !to || activeElement === from || !element.contains(activeElement)) {
    event.preventDefault();
    to?.focus();
  }
};

/** Contain panel keyboard navigation; the caller owns initial focus and restoration. */
export const trapFocus =
  (onClose: () => void): Attachment<HTMLElement> =>
  (element) => {
    traps.push(element);
    const handleKeydown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || traps.at(-1) !== element) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        wrapTab(event, element);
      }
    };
    globalThis.addEventListener("keydown", handleKeydown);
    return () => {
      globalThis.removeEventListener("keydown", handleKeydown);
      const index = traps.indexOf(element);
      if (index !== -1) {
        traps.splice(index, 1);
      }
    };
  };
