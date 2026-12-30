import type { Attachment } from "svelte/attachments";

const pending = new WeakSet<Element>();
let observer: IntersectionObserver | undefined;

const announceNear = (
  entries: readonly IntersectionObserverEntry[],
  activeObserver: IntersectionObserver,
): void => {
  for (const { isIntersecting, target } of entries) {
    if (isIntersecting && target instanceof HTMLElement) {
      activeObserver.unobserve(target);
      if (pending.delete(target)) {
        target.dispatchEvent(new Event("ledger-sprite-near"));
      }
    }
  }
};

/**
 * Loads a sprite's CSS mask once it's near the reader, like the lazy image. The mask's image is
 * decoded before `--sprite-url` is set & `data-mask-ready` appears, because an unloaded mask paints
 * its whole box: the tinted square that flashed while sprites loaded slowly.
 */
export const ledgerSpriteMask =
  (url: string): Attachment<HTMLElement> =>
  (element) => {
    let cancelled = false;
    const load = async (target: HTMLElement): Promise<void> => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.src = url;
      try {
        await image.decode();
      } catch {
        // A sprite that fails to load keeps its plain image, which shows its own broken state.
        return;
      }
      if (cancelled) {
        return;
      }
      target.style.setProperty("--sprite-url", `url("${url}")`);
      target.dataset.maskReady = "";
    };

    if (typeof IntersectionObserver === "undefined") {
      void load(element);
    } else {
      observer ??= new IntersectionObserver(announceNear, { rootMargin: "256px" });
      pending.add(element);
      element.addEventListener("ledger-sprite-near", () => void load(element), { once: true });
      observer.observe(element);
    }
    return () => {
      cancelled = true;
      pending.delete(element);
      observer?.unobserve(element);
      element.style.removeProperty("--sprite-url");
      delete element.dataset.maskReady;
    };
  };
