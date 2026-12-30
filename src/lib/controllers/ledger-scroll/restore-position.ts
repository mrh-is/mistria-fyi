import { tick } from "svelte";

import { LEDGER_MOUNT_EVENT } from "#lib/components/ledger/ledger-context.js";
import { createDeferred } from "#lib/utils/deferred.js";
import { hasText } from "#lib/utils/has-text.js";

import { ledgerContent } from "./reading-position.js";
import type { ReadingPosition } from "./reading-position.js";

/** How long a restored row stays pinned while the rows around it settle. */
const ALIGNMENT_HOLD_MS = 1500;

const nextFrame = async (): Promise<void> => {
  const { promise, resolve } = createDeferred<undefined>();
  requestAnimationFrame(() => {
    resolve(undefined);
  });
  await promise;
};

const onReaderAction = (stop: () => void, signal: AbortSignal): void => {
  const options = { capture: true, signal };
  // A press is the reader acting, such as opening a fold above the row, so stop pinning it.
  globalThis.addEventListener("pointerdown", stop, options);
  globalThis.addEventListener(
    "keydown",
    ({ key }) => {
      // Tab can scroll the newly focused control into view, which pinning would undo.
      if (key === "Tab") {
        stop();
      }
    },
    options,
  );
};

/** Resolves once the reader takes over, `signal` aborts, or the hold runs out. */
const holdEnds = async (signal: AbortSignal): Promise<void> => {
  const { promise, resolve } = createDeferred<undefined>();
  const listeners = new AbortController();
  const stop = (): void => {
    resolve(undefined);
  };
  const timer = setTimeout(stop, ALIGNMENT_HOLD_MS);
  signal.addEventListener("abort", stop, { signal: listeners.signal });
  onReaderAction(stop, listeners.signal);
  await promise;
  clearTimeout(timer);
  listeners.abort();
};

/**
 * Rows can settle above and below the anchor without changing the ledger's overall height.
 * Hold the anchor while nearby rows finish laying out, or until the reader scrolls or presses.
 */
const holdAlignment = async (align: () => void, signal: AbortSignal): Promise<void> => {
  if (!ledgerContent() || signal.aborted) {
    return;
  }
  let holding = true;
  const check = (): void => {
    if (holding && !signal.aborted) {
      align();
      requestAnimationFrame(check);
    }
  };
  requestAnimationFrame(check);
  await holdEnds(signal);
  holding = false;
};

/** Rows mount near the screen, so ask the section to mount a window around the target first. */
const mountRow = async (section: HTMLElement, key: string): Promise<void> => {
  const request = async (elements: Iterable<Element>): Promise<void> => {
    for (const element of elements) {
      element.dispatchEvent(new CustomEvent(LEDGER_MOUNT_EVENT, { detail: key }));
    }
    await tick();
  };
  if (section.matches("[data-ledger-section]")) {
    await request([section]);
    return;
  }
  // A place mounts its ledger first, and only then can the ledger mount the row.
  await request([section]);
  if (section.isConnected) {
    await request(section.querySelectorAll("[data-ledger-section]"));
  }
};

const isClosedDisclosure = (element: Element): boolean =>
  element.getAttribute("hidden") === "until-found" || element.matches("details:not([open])");

/** Open each closed disclosure around the target, from the outer shelf inward. */
const openDisclosures = (target: HTMLElement): void => {
  const disclosures: HTMLElement[] = [];
  let element: HTMLElement | null = target;
  while (element) {
    if (isClosedDisclosure(element)) {
      disclosures.unshift(element);
    }
    element = element.parentElement;
  }
  for (const disclosure of disclosures) {
    if (disclosure instanceof HTMLDetailsElement) {
      disclosure.open = true;
    } else {
      disclosure.dispatchEvent(new Event("beforematch"));
    }
  }
};

/** Bring the row, or its section, back to where it was on screen & keep it there as rows settle. */
const alignTarget = async (
  target: HTMLElement,
  top: number,
  signal: AbortSignal,
): Promise<void> => {
  const align = (): void => {
    const drift = target.getBoundingClientRect().top - top;
    if (!signal.aborted && target.isConnected && Math.abs(drift) >= 1) {
      globalThis.scrollBy({ behavior: "instant", top: drift });
    }
  };
  align();
  // Rows near the restored viewport replace their intrinsic estimates with real heights.
  await nextFrame();
  await nextFrame();
  align();
  await holdAlignment(align, signal);
};

const openPosition = async (
  section: HTMLElement,
  { fact, key }: ReadingPosition,
): Promise<HTMLElement> => {
  if (hasText(key)) {
    await mountRow(section, key);
  }
  const row = hasText(fact)
    ? section.querySelector<HTMLElement>(`[data-ledger-fact="${CSS.escape(fact)}"]`)
    : undefined;
  openDisclosures(row ?? section);
  await tick();
  return row?.checkVisibility() === true ? row : section;
};

const restorePosition = async (position: ReadingPosition, signal: AbortSignal): Promise<void> => {
  await tick();
  const section = signal.aborted
    ? undefined
    : ledgerContent()?.querySelector<HTMLElement>(`#${CSS.escape(position.section)}`);
  if (!section) {
    return;
  }
  const target = await openPosition(section, position);
  if (section.isConnected) {
    await alignTarget(target, position.top, signal);
  }
};

export { nextFrame, restorePosition };
