import { tick } from "svelte";

import { LEDGER_ARRIVAL_EVENT } from "#lib/components/ledger/ledger-context.js";
import { cancelOnReaderScroll, ledgerJump } from "#lib/controllers/ledger-scroll/reader-scroll.js";
import { nextFrame } from "#lib/controllers/ledger-scroll/restore-position.js";

const focusHeading = (section: HTMLElement): void => {
  const heading = section.matches("[data-ledger-index-heading]")
    ? section
    : section.querySelector<HTMLElement>("h3");
  heading?.focus({ preventScroll: true });
};

const reopenLinkedSection = async (section: HTMLElement, signal: AbortSignal): Promise<void> => {
  const ledgerSection = section.matches("[data-source-section]")
    ? section.querySelector("[data-ledger-section]")
    : section;
  ledgerSection?.dispatchEvent(new Event(LEDGER_ARRIVAL_EVENT, { bubbles: true }));
  await tick();
  if (!signal.aborted && section.isConnected) {
    focusHeading(section);
  }
};

/** The router scrolls on a repeat click without changing the reactive URL. */
const reopenOnRepeatClick = (target: string, signal: AbortSignal): void => {
  globalThis.addEventListener(
    "click",
    (event) => {
      if (ledgerJump(event)?.hash !== globalThis.location.hash) {
        return;
      }
      requestAnimationFrame(() => {
        const section = document.querySelector<HTMLElement>(`#${target}`);
        if (!signal.aborted && section) {
          void reopenLinkedSection(section, signal);
        }
      });
    },
    { capture: true, signal },
  );
};

const alignArrival = async (target: string, superseded: () => boolean): Promise<void> => {
  await tick();
  // The browser handles the anchor click after the router updates its reactive URL.
  await nextFrame();
  const section = superseded() ? undefined : document.querySelector<HTMLElement>(`#${target}`);
  if (!section) {
    return;
  }
  const align = (): void => {
    if (!superseded() && section.isConnected) {
      section.scrollIntoView({ behavior: "instant", block: "start" });
    }
  };
  align();
  focusHeading(section);
  // Rows near the target replace their intrinsic size estimates with real heights.
  await nextFrame();
  align();
};

/** Align after the target's containing groups and shelves have opened. */
export const useLedgerArrival = (
  readTarget: () => string,
  restoringScroll: () => boolean = () => false,
): void => {
  $effect(() => {
    const target = readTarget();
    if (!target) {
      return;
    }
    const arrival = new AbortController();
    const listeners = new AbortController();
    const stop = cancelOnReaderScroll(() => {
      arrival.abort();
    });
    reopenOnRepeatClick(target, listeners.signal);
    void alignArrival(target, () => arrival.signal.aborted || restoringScroll());
    return () => {
      listeners.abort();
      arrival.abort();
      stop();
    };
  });
};
