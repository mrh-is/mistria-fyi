import type { Shelf } from "#lib/engine/shelves.js";

/**
 * Reports the element's height from the observer's own measurement. `bind:offsetHeight` reads layout
 * in each callback, which forces a layout per section on a page with hundreds of them.
 */
const observeHeight =
  (onHeight: (height: number) => void) =>
  (element: HTMLElement): (() => void) => {
    const observer = new ResizeObserver(([entry]) => {
      const [{ blockSize }] = entry.borderBoxSize;
      if (blockSize > 0) {
        onHeight(blockSize);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  };

const isStuck = (head: HTMLElement, section: HTMLElement): boolean => {
  const { top } = head.getBoundingClientRect();
  const stickyTop = Number(getComputedStyle(head).top.replace("px", ""));
  return Math.abs(top - stickyTop) <= 1 && section.getBoundingClientRect().top < top - 1;
};

/** The open shelf passing under the head. A closed fold names itself, so it never counts. */
const shelfUnderHead = (
  head: HTMLElement,
  container: HTMLElement,
  shelves: readonly Shelf[],
): Shelf => {
  const line = head.getBoundingClientRect().bottom + 1;
  const passed = [...container.querySelectorAll<HTMLElement>("[data-shelf]")].findLast(
    (element) =>
      !(element instanceof HTMLDetailsElement && !element.open) &&
      element.getBoundingClientRect().top <= line,
  );
  return shelves.find((shelf) => shelf === passed?.dataset.shelf) ?? "todo";
};

export { isStuck, observeHeight, shelfUnderHead };
