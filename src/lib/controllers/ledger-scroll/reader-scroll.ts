const SCROLL_KEYS = new Set(["ArrowDown", "ArrowUp", "End", "Home", "PageDown", "PageUp", " "]);

const ledgerJump = (event: MouseEvent): HTMLAnchorElement | undefined => {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return undefined;
  }
  return event.target instanceof Element
    ? (event.target.closest<HTMLAnchorElement>('[data-ledger-layout] a[href^="#"]') ?? undefined)
    : undefined;
};

/** Let the reader take control before background mounting has settled. */
const cancelOnReaderScroll = (cancel: () => void): (() => void) => {
  const listeners = new AbortController();
  const options = { passive: true, signal: listeners.signal };
  globalThis.addEventListener("wheel", cancel, options);
  globalThis.addEventListener("touchmove", cancel, options);
  globalThis.addEventListener(
    "keydown",
    (event) => {
      if (
        SCROLL_KEYS.has(event.key) &&
        !(event.target instanceof HTMLElement && event.target.closest("input, textarea, select"))
      ) {
        cancel();
      }
    },
    options,
  );
  return () => {
    listeners.abort();
  };
};

export { cancelOnReaderScroll, ledgerJump };
