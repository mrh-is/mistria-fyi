import { tick } from "svelte";

const isRendered = (element: HTMLElement): boolean =>
  element.isConnected && element.closest("[hidden]") === null;

/** The page's other section triggers, nearest first: the ones after `focused`, then those before. */
const nearestTriggers = (focused: HTMLElement): HTMLElement[] => {
  const triggers = [
    ...document.querySelectorAll<HTMLElement>("button[data-section-trigger]"),
  ].filter((trigger) => !trigger.contains(focused));
  const isFollowing = (trigger: HTMLElement): boolean =>
    (focused.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  return [
    ...triggers.filter((trigger) => isFollowing(trigger)),
    ...triggers.filter((trigger) => !isFollowing(trigger)).toReversed(),
  ];
};

/**
 * Call before focused content may leave the page. The returned function, called once it may have
 * left, waits for the page to settle, then restores focus to that element if it's still on the page. Otherwise it moves focus to the
 * nearest section trigger still on the page: the next one, or else the closest one before it.
 */
export const captureFocusFallback = (): (() => Promise<void>) => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || focused === document.body) {
    return () => Promise.resolve();
  }
  const fallbacks = nearestTriggers(focused);
  return async () => {
    // A category hides only after its last section reports, so wait for the page to settle.
    await tick();
    const current = document.activeElement;
    // Someone else moved focus already, or the focused element stayed.
    if (current !== focused && current !== null && current !== document.body) {
      return;
    }
    if (isRendered(focused)) {
      // Moving a node blurs whatever it contains, so an element that moved takes focus back.
      if (current !== focused) {
        focused.focus({ preventScroll: true });
      }
      return;
    }
    fallbacks.find((trigger) => isRendered(trigger))?.focus();
  };
};
