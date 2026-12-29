import type { CategoryKey } from "#lib/engine/categories.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { LocaleCode } from "#lib/types/locale.js";

/** A CSS color, as a `var()` reference to a token, that the page chrome reads as `--primary`. */
type PageAccent = "var(--color-home-accent)" | `var(--color-category-${CategoryKey})`;

interface PageMetadata {
  /** Colors the page chrome. Category pages use their own token; everything else is the home accent. */
  readonly accent: PageAccent;
  readonly description: string;
  /** Absent means indexable; the sitemap lists every page without a directive. */
  readonly robots?: RobotsDirective;
  readonly title: string;
  /** `"hidden"` removes the bottom toolbar entirely (legal & dev pages). */
  readonly toolbar: "hidden" | ToolbarConfig;
}

/** What a `+page.ts` load supplies; `pageMetadata` fills in the rest. */
interface PageMetadataInput {
  /** Defaults to the home accent. */
  readonly accent?: PageAccent;
  readonly description: string;
  readonly robots?: RobotsDirective;
  readonly title: string;
  /** Defaults to a visible toolbar with every optional control off. */
  readonly toolbar?: "hidden" | Partial<ToolbarConfig>;
}

type RobotsDirective = "noindex, follow" | "noindex, nofollow";

interface ToolbarConfig {
  /** Shows the clock, which sets the season & weather the page's shelves read. */
  readonly clock: boolean;
  /** Shows the filter button, on pages with source type filters. */
  readonly filter: boolean;
  /** Shows the toolbar's in-page name filter (`toolbarState.searchQuery`). */
  readonly search: boolean;
}

const DEFAULT_TOOLBAR: ToolbarConfig = { clock: false, filter: false, search: false };

const errorPageMetadata = (status: number, locale: LocaleCode): PageMetadata =>
  inLocale(locale, () => formatErrorPageMetadata(status));

const formatErrorPageMetadata = (status: number): PageMetadata =>
  pageMetadata({
    description: "We couldn’t find that page in the field guide.",
    robots: "noindex, nofollow",
    title: String(status),
  });

/** Resolves every default so consumers never have to interpret an absent field. */
const pageMetadata = (input: PageMetadataInput): PageMetadata => {
  const { accent = "var(--color-home-accent)", toolbar = {}, ...rest } = input;
  return {
    ...rest,
    accent,
    toolbar: toolbar === "hidden" ? "hidden" : { ...DEFAULT_TOOLBAR, ...toolbar },
  };
};

export { SITE_NAME, SITE_ORIGIN } from "./site.js";
export { errorPageMetadata, pageMetadata };
export type { PageAccent, PageMetadata, PageMetadataInput, RobotsDirective, ToolbarConfig };
