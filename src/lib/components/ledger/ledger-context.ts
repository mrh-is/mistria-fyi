import { getContext, setContext } from "svelte";

import type { SourceFilterId } from "#lib/data/source-filters.js";

/** How a row’s sprite is drawn on its shelf. */
type LedgerSpriteTreatment = "completed" | "not-now" | "spoiler" | "todo";

/** What the page's index offers the sections inside it. */
interface LedgerIndexContext {
  /** The jump list's popover id, while the index rail is hidden; otherwise `undefined`. */
  readonly jumpList: string | undefined;
}

const key = Symbol("ledger-index");

const setLedgerIndexContext = (context: LedgerIndexContext): void => {
  setContext(key, context);
};

const getLedgerIndexContext = (): LedgerIndexContext | undefined =>
  getContext<LedgerIndexContext | undefined>(key);

const sectionKey = Symbol("ledger-section");

/** What a section tells its rows: the source family its place already names, if any. */
interface LedgerSectionContext {
  readonly categoryDetails: boolean;
  readonly contextualFamily: SourceFilterId | undefined;
}

const setLedgerSectionContext = (context: LedgerSectionContext): void => {
  setContext(sectionKey, context);
};

const getLedgerSectionContext = (): LedgerSectionContext | undefined =>
  getContext<LedgerSectionContext | undefined>(sectionKey);

/**
 * Asks a ledger section to mount the window around the row whose key is the event's `detail`, as
 * Back & search clear do before restoring the reading position on that row.
 */
const LEDGER_MOUNT_EVENT = "ledgermount";
/**
 * Asks a linked section, and the folds around it, to open, as a repeated click on the current
 * fragment does. It bubbles so each containing fold can open itself.
 */
const LEDGER_ARRIVAL_EVENT = "ledgerarrival";

interface LedgerRequests {
  readonly arrive: () => void;
  readonly mount: (key: string) => void;
}

/** Answers the ledger's mount & arrival requests on a section. */
const onLedgerRequests =
  ({ arrive, mount }: LedgerRequests) =>
  (element: HTMLElement): (() => void) => {
    const listeners = new AbortController();
    const { signal } = listeners;
    element.addEventListener(
      LEDGER_MOUNT_EVENT,
      (event) => {
        if (event instanceof CustomEvent && typeof event.detail === "string") {
          mount(event.detail);
        }
      },
      { signal },
    );
    element.addEventListener(LEDGER_ARRIVAL_EVENT, arrive, { signal });
    return () => {
      listeners.abort();
    };
  };

export {
  getLedgerIndexContext,
  getLedgerSectionContext,
  LEDGER_ARRIVAL_EVENT,
  LEDGER_MOUNT_EVENT,
  onLedgerRequests,
  setLedgerIndexContext,
  setLedgerSectionContext,
};
export type { LedgerIndexContext, LedgerSectionContext, LedgerSpriteTreatment };
