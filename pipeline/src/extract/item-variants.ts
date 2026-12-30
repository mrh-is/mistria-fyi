import type { ItemId, ItemVariant } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { toItemId } from "../ids.js";
import { compareStrings } from "../ordering.js";
import type { ItemVariantSet } from "../overrides/item-variants.js";

/** Rows of one almanac category that show the same English name, by canonical item ID. */
interface SameNameRowSet {
  readonly ids: readonly string[];
  readonly name: string;
}

/** What {@link proposeItemVariants} suggests for a set the reviewed table doesn’t cover yet. */
type ItemVariantProposal =
  | {
      readonly from: "description" | "id";
      readonly kind: "named";
      /** Each row’s differentiator, in the game’s English wording. */
      readonly phrases: Readonly<Record<string, string>>;
      /** Why a human should look before this is committed; empty when it’s clear-cut. */
      readonly review: readonly string[];
    }
  | { readonly kind: "unnamed"; readonly reason: string };

/**
 * Groups `rows` (canonical ID & English name, one per almanac entry) by name, keeping only names
 * that more than one row shares. Sets & their IDs come back sorted, so errors read the same on
 * every run.
 */
const findSameNameRowSets = (
  rows: readonly Readonly<{ id: string; name: string }>[],
): SameNameRowSet[] => {
  const byName = new Map<string, string[]>();
  for (const { id, name } of rows) {
    byName.set(name, [...(byName.get(name) ?? []), id]);
  }
  return [...byName]
    .filter(([, ids]) => ids.length > 1)
    .map(([name, ids]) => ({ ids: ids.toSorted(compareStrings), name }))
    .toSorted((left, right) => compareStrings(left.name, right.name));
};

const checkReviewedDescription = (
  id: string,
  { actual, expected }: Readonly<{ actual: string | undefined; expected: string }>,
  errors: Mutable<string[]>,
): void => {
  if (actual !== expected) {
    errors.push(
      `Reviewed description for “${id}” changed: ${JSON.stringify(expected)} → ${JSON.stringify(actual)}`,
    );
  }
};

const recordSeenVariant = (
  variant: ItemVariant,
  setName: string,
  { errors, seen }: Readonly<{ errors: Mutable<string[]>; seen: Mutable<Set<ItemVariant>> }>,
): void => {
  if (seen.has(variant)) {
    errors.push(`Reviewed set “${setName}” repeats variant “${variant}”`);
  }
  seen.add(variant);
};

const recordReviewedVariants = (
  { review, set }: Readonly<{ review: ItemVariantSet; set: SameNameRowSet }>,
  descriptions: Readonly<Record<string, string | undefined>>,
  {
    errors,
    variants,
  }: Readonly<{ errors: Mutable<string[]>; variants: Mutable<Map<ItemId, ItemVariant>> }>,
): void => {
  const seen = new Set<ItemVariant>();
  for (const [id, { description, variant }] of Object.entries(review.named)) {
    checkReviewedDescription(id, { actual: descriptions[id], expected: description }, errors);
    recordSeenVariant(variant, set.name, { errors, seen });
    const itemId = toItemId(id);
    const existing = variants.get(itemId);
    if (existing !== undefined && existing !== variant) {
      errors.push(`Reviewed row “${id}” has conflicting variants “${existing}” and “${variant}”`);
    }
    variants.set(itemId, variant);
  }
};

const recordStaleReviews = (
  unmatched: ReadonlySet<string>,
  reviewByKey: ReadonlyMap<string, ItemVariantSet>,
  errors: Mutable<string[]>,
): void => {
  for (const key of unmatched) {
    const review = reviewByKey.get(key);
    errors.push(
      `Reviewed set “${review?.name ?? key}” (${key}) no longer matches any same-name almanac rows`,
    );
  }
};

const assertValidVariantReviews = (errors: readonly string[]): void => {
  if (errors.length > 0) {
    throw new Error(`Item variant review is out of date:\n  - ${errors.join("\n  - ")}`);
  }
};

/**
 * Checks every same-name set against the reviewed table and returns each named row’s variant. It
 * throws when a set isn’t covered, when a set’s rows or descriptions no longer match their review,
 * when a set’s variants don’t tell its rows apart, & when a reviewed set no longer occurs. A new
 * game version therefore forces review instead of shipping unnamed or stale rows.
 */
const resolveItemVariants = (
  sets: readonly SameNameRowSet[],
  descriptions: Readonly<Record<string, string | undefined>>,
  reviewed: readonly ItemVariantSet[],
): Map<ItemId, ItemVariant> => {
  const reviewByKey = new Map(reviewed.map((set) => [setKey(Object.keys(set.named)), set]));
  const unmatched = new Set(reviewByKey.keys());
  const variants = new Map<ItemId, ItemVariant>();
  const errors: string[] = [];

  const reviewSet = (set: SameNameRowSet): void => {
    const key = setKey(set.ids);
    const review = reviewByKey.get(key);
    if (!review) {
      errors.push(
        `Same-name almanac rows “${set.name}” (${set.ids.join(", ")}) aren’t in the reviewed table; proposal: ${JSON.stringify(proposeItemVariants(set, descriptions))}`,
      );
      return;
    }
    unmatched.delete(key);
    if (review.name !== set.name) {
      errors.push(`Reviewed set “${review.name}” is now named “${set.name}”`);
    }
    recordReviewedVariants({ review, set }, descriptions, { errors, variants });
  };
  for (const set of sets) {
    reviewSet(set);
  }

  recordStaleReviews(unmatched, reviewByKey, errors);
  assertValidVariantReviews(errors);
  return variants;
};

const proposeFromDescriptions = (
  ids: readonly string[],
  texts: readonly string[],
): ItemVariantProposal => {
  const diffs = differingTokens(texts.map((text) => text.match(/[\w'-]+|[^\w\s]/gu) ?? []));
  const phrases = diffs.map((tokens) => toPhrase(tokens));
  if (phrases.every(Boolean)) {
    const review = sharesInnerToken(diffs)
      ? ["The descriptions differ in more than one phrase; pick the one that names the row."]
      : [];
    return { from: "description", kind: "named", phrases: zip(ids, phrases), review };
  }
  return { kind: "unnamed", reason: "At least one description names no difference." };
};

/**
 * Applies the mechanical review rules to one set: description first, ID second. Each row’s
 * differentiator is what its text doesn’t share with every other row, so shared wording (“left
 * version”) never becomes part of a name, and IDs that differ mid-stem still diff cleanly. A set
 * whose IDs differ only by a bare version number (`_v1`, `_v2`) needs manual naming. So does one
 * where some rows have no differentiator, which a reviewer may name with a counterpart word (“Plain”).
 */
const proposeItemVariants = (
  set: SameNameRowSet,
  descriptions: Readonly<Record<string, string | undefined>>,
): ItemVariantProposal => {
  const texts = set.ids.map((id) => descriptions[id] ?? "");
  if (new Set(texts).size === texts.length) {
    return proposeFromDescriptions(set.ids, texts);
  }
  if (new Set(texts).size > 1) {
    return { kind: "unnamed", reason: "Some descriptions match while others differ." };
  }

  const phrases = differingTokens(set.ids.map((id) => id.split("_"))).map((tokens) =>
    tokens.join(" "),
  );
  if (phrases.every((phrase) => phrase !== "" && !/^v\d+$/u.test(phrase))) {
    return {
      from: "id",
      kind: "named",
      phrases: zip(set.ids, phrases),
      review: ["Named from IDs alone; check that each ID word is a player-facing name."],
    };
  }
  return { kind: "unnamed", reason: "Identical descriptions, and the IDs name no difference." };
};

const setKey = (ids: readonly string[]): string => ids.toSorted(compareStrings).join(", ");

/** Strips the tokens every sequence shares at its start & end, leaving each one’s difference. */
const differingTokens = (sequences: readonly (readonly string[])[]): string[][] => {
  const shortest = Math.min(...sequences.map((tokens) => tokens.length));
  const sharedAt = (index: (tokens: readonly string[]) => string): boolean =>
    new Set(sequences.map((tokens) => index(tokens).toLowerCase())).size === 1;
  let start = 0;
  while (start < shortest && sharedAt((tokens) => tokens[start])) {
    start++;
  }
  let end = 0;
  while (end < shortest - start && sharedAt((tokens) => tokens[tokens.length - 1 - end])) {
    end++;
  }
  return sequences.map((tokens) => tokens.slice(start, tokens.length - end));
};

/** Whether a token occurs inside every difference, splitting each into more than one phrase. */
const sharesInnerToken = (diffs: readonly (readonly string[])[]): boolean => {
  const [first, ...rest] = diffs.map(
    (tokens) => new Set(tokens.map((token) => token.toLowerCase())),
  );
  return [...first].some((token) => rest.every((tokens) => tokens.has(token)));
};

/** Drops leading articles & trailing punctuation: “An orange” → “orange”. */
const toPhrase = (tokens: readonly string[]): string => {
  const words = [...tokens];
  while (words.length > 0 && /^(?:a|an)$/iu.test(words[0])) {
    words.shift();
  }
  while (words.length > 0 && /^[^\w]+$/u.test(words.at(-1) ?? "")) {
    words.pop();
  }
  return words.join(" ").toLowerCase();
};

const zip = (ids: readonly string[], phrases: readonly string[]): Record<string, string> =>
  Object.fromEntries(ids.map((id, index) => [id, phrases[index]]));

export { findSameNameRowSets, proposeItemVariants, resolveItemVariants };
export type { ItemVariantProposal, SameNameRowSet };
