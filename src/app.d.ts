import type { PageMetadata } from "#lib/data/page-metadata.js";
import type { LocaleCode } from "#lib/types/locale.js";

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces

interface Turnstile {
  readonly remove: (widgetId: string) => void;
  readonly render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  readonly reset: (widgetId: string) => void;
}

interface TurnstileRenderOptions {
  readonly action?: string;
  readonly appearance?: "always" | "execute" | "interaction-only";
  readonly "before-interactive-callback"?: () => void;
  readonly callback?: (token: string) => void;
  readonly "error-callback"?: (errorCode: string) => void;
  readonly "expired-callback"?: () => void;
  readonly sitekey: string;
  readonly theme?: "auto" | "dark" | "light";
}

declare global {
  namespace App {
    interface PageData {
      locale: LocaleCode;
      metadata: PageMetadata;
    }
    interface PageState {
      /** The Almanac sections the reader opened from their one-line entries, kept per history entry. */
      almanacOpened?: string[];
      /** Category ledger folds, keyed by section or subsection ID. */
      categoryLedgerFolds?: Record<string, boolean>;
      /** Whole sections the reader chose to reveal in this history entry. */
      categoryLedgerRevealed?: string[];
    }
  }

  interface Window {
    turnstile?: Turnstile;
  }

  var turnstile: Turnstile | undefined;
}
