import { nameCollator } from "#lib/data/names.js";
import { CATEGORY_DEFINITIONS } from "#lib/engine/categories.js";
import type { SearchCategoryKey } from "#lib/engine/categories.js";
import { createProgressContext } from "#lib/engine/progress.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId } from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { matchKey, matchesTerms } from "#lib/utils/name-match.js";

interface SearchResult {
  readonly available: boolean;
  readonly category: SearchCategoryKey;
  readonly completed: boolean;
  readonly detail?: string;
  readonly fullName?: string;
  readonly id: string;
  readonly name: string;
  /** The item pictured on the result's category-page row; absent where that row has no picture. */
  readonly sprite?: ItemId;
  /** A word under the name that tells same-named rows apart, such as an almanac variant. */
  readonly subtitle?: string;
}

/**
 * One searchable entity. `localizedName` & `englishName` are the strings matched against the
 * query, so an English query still finds an entity while browsing another locale; `result` builds
 * the displayed row only for a match.
 */
interface SearchCandidate {
  readonly englishName: string;
  readonly localizedName: string;
  /** Further names matched the same way, such as the other members of a merged almanac row. */
  readonly otherEnglishNames?: readonly string[];
  readonly otherLocalizedNames?: readonly string[];
  readonly result: () => SearchResult;
  /**
   * Secondary terms, such as a variant word, matched per word with the names (“white window”).
   * A match only through them ranks below every name match.
   */
  readonly terms?: { readonly english: readonly string[]; readonly localized: readonly string[] };
}

/**
 * What a search provider reads: its category's projection in `projectionContext`, with spoilers
 * flagged from `progressionState`, named in `locale`.
 */
interface SearchContext {
  readonly locale: LocaleCode;
  readonly progressionState: UserProgressionState;
  readonly projectionContext: ProgressContext;
}

interface SearchInputs {
  /** What decides availability, which never knows about "Show spoilers". */
  readonly availabilityState?: UserProgressionState;
  readonly completed: ProgressState;
  readonly locale: LocaleCode;
  readonly progressionState: UserProgressionState;
  readonly worldState: WorldDay;
}

const searchAllCategories = (
  query: string,
  {
    completed,
    locale,
    progressionState,
    worldState,
    availabilityState = progressionState,
  }: SearchInputs,
): SearchResult[] => {
  const foldedQuery = matchKey(query, locale);
  const englishQ = matchKey(query, "en");
  if (!foldedQuery) {
    return [];
  }

  // Search's own context, independent of page filters, with spoilers flagged from the player's
  // progression. Registry order is the stable order for equally ranked results.
  const context: SearchContext = {
    locale,
    progressionState,
    projectionContext: createProgressContext(completed, availabilityState, worldState),
  };
  const { results, termMatches } = collectCategoryMatches(context, {
    englishQ,
    foldedQuery,
    locale,
    query,
  });
  return rankResults(results, termMatches, { foldedQuery, locale });
};

interface MatchQuery {
  readonly englishQ: string;
  readonly foldedQuery: string;
  readonly locale: LocaleCode;
  readonly query: string;
}

const collectCategoryMatches = (context: SearchContext, query: MatchQuery) => {
  const results: SearchResult[] = [];
  const termMatches = new Set<SearchResult>();
  for (const { search } of CATEGORY_DEFINITIONS) {
    if (search) {
      appendCategoryMatches(search(context), query, { results, termMatches });
    }
  }

  return { results, termMatches };
};

const appendCategoryMatches = (
  candidates: Iterable<SearchCandidate>,
  query: MatchQuery,
  {
    results,
    termMatches,
  }: Readonly<{ results: Mutable<SearchResult[]>; termMatches: Mutable<Set<SearchResult>> }>,
): void => {
  for (const candidate of candidates) {
    const match = candidateMatch(candidate, query);
    if (match) {
      const result = candidate.result();
      if (match === "terms") {
        termMatches.add(result);
      }
      results.push(result);
    }
  }
};

const candidateMatch = (
  candidate: SearchCandidate,
  { englishQ, foldedQuery, locale, query }: MatchQuery,
): "name" | "terms" | undefined => {
  const localizedNames = [candidate.localizedName, ...(candidate.otherLocalizedNames ?? [])];
  const englishNames = [candidate.englishName, ...(candidate.otherEnglishNames ?? [])];
  if (
    localizedNames.some((name) => matchKey(name, locale).includes(foldedQuery)) ||
    englishNames.some((name) => matchKey(name, "en").includes(englishQ))
  ) {
    return "name";
  }
  return candidate.terms &&
    (matchesTerms(localizedNames, candidate.terms.localized, { locale, query }) ||
      matchesTerms(englishNames, candidate.terms.english, { locale: "en", query }))
    ? "terms"
    : undefined;
};

/**
 * Name matches before `termMatches`, then prefix matches first, then available before
 * unavailable, then alphabetical. `foldedQuery` is already folded per `matchKey`.
 */
const rankResults = (
  results: readonly SearchResult[],
  termMatches: ReadonlySet<SearchResult>,
  { foldedQuery, locale }: Pick<MatchQuery, "foldedQuery" | "locale">,
): SearchResult[] => {
  const collator = nameCollator(locale);
  const ranked = results.map((result) => {
    const name = result.fullName ?? result.name;
    return {
      name,
      prefix: matchKey(name, locale).startsWith(foldedQuery),
      result,
      term: termMatches.has(result),
    };
  });
  return ranked
    .toSorted((left, right) => {
      if (left.term !== right.term) {
        return left.term ? 1 : -1;
      }
      if (left.prefix !== right.prefix) {
        return left.prefix ? -1 : 1;
      }
      if (left.result.available !== right.result.available) {
        return left.result.available ? -1 : 1;
      }
      return collator.compare(left.name, right.name);
    })
    .map(({ result }) => result);
};

export { searchAllCategories };
export type { SearchCandidate, SearchContext, SearchResult };
