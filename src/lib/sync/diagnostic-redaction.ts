import type { Mutable } from "#lib/utils/mutable.js";

/** Private comparison inputs for game-owned IDs; none of these belong in the public log. */
interface PrivateValues {
  readonly credentials: readonly (null | string | undefined)[];
  readonly farmNames: readonly (null | string | undefined)[];
  readonly farmNumbers: readonly (null | string | undefined)[];
  readonly playerNames: readonly (null | string | undefined)[];
}

interface DiagnosticRedaction {
  readonly id: (value: string) => string;
  readonly remember: (values: Partial<PrivateValues>) => void;
}

const REDACTED = "[redacted]";
/** Keep ordinary words such as `almanac` readable for a player named “Al”. */
const MIN_SUBSTRING_NAME = 3;
/** Separate from the public event budget; private patterns live only in this tab's closure. */
const MAX_PRIVATE_PATTERN_BYTES = 16_384;
const ROMANIZED: ReadonlyMap<string, string> = new Map([
  ["ß", "ss"],
  ["æ", "ae"],
  ["ð", "d"],
  ["ø", "o"],
  ["þ", "th"],
  ["đ", "d"],
  ["ı", "i"],
  ["ł", "l"],
  ["œ", "oe"],
]);

/** Fold names on both sides; keep acronym boundaries too, as in `BONote` → `BO Note`. */
const nameWords = (value: string): string[] =>
  value
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(
      /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/gu,
      " ",
    )
    .toLowerCase()
    .replaceAll(/[æðđıłøœßþ]/gu, (letter) => ROMANIZED.get(letter) ?? letter)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const isString = (value: null | string | undefined): value is string =>
  typeof value === "string" && value.length > 0;

const mentionsSecret = (secrets: ReadonlySet<string>, value: string): boolean => {
  const lower = value.toLowerCase();
  return [...secrets].some((secret) => lower.includes(secret));
};

/** A short name counts only as a whole word; a longer one counts anywhere. */
const mentionsName = (names: ReadonlySet<string>, value: string): boolean => {
  const words = nameWords(value);
  const joined = words.join("");
  return [...names].some((name) =>
    name.length < MIN_SUBSTRING_NAME ? words.includes(name) : joined.includes(name),
  );
};

/** The whole name, then each of its words. */
const namesOf = (words: readonly string[]): string[] => [words.join(""), ...words];

const namePatterns = ({ farmNames = [], playerNames = [] }: Partial<PrivateValues>): string[] => [
  ...playerNames.filter((entry) => isString(entry)).flatMap((value) => namesOf(nameWords(value))),
  // A farm's name counts as a whole: its individual words are often “rose” or “farm”.
  ...farmNames.filter((entry) => isString(entry)).map((value) => nameWords(value).join("")),
];

/**
 * Unknown IDs come from game ID lists, not arbitrary save text. Preserve them unless they contain
 * a known private value or cannot fit the public ID shape. Do not guess personal information from
 * dates, digit runs, or similar patterns. See the source-based feedback redaction decision.
 */
const createDiagnosticRedaction = (): DiagnosticRedaction => {
  const exact = new Set<string>();
  const names = new Set<string>();
  let bytes = 0;
  let redactAll = false;

  const rememberPattern = (set: Mutable<Set<string>>, value: string): void => {
    if (redactAll || !value || set.has(value)) {
      return;
    }
    const size = new TextEncoder().encode(value).byteLength;
    if (bytes + size > MAX_PRIVATE_PATTERN_BYTES) {
      // Never forget a secret while retaining IDs that might contain it. Exhausting the private
      // budget conservatively hides all IDs for the rest of this tab's session.
      redactAll = true;
      exact.clear();
      names.clear();
      return;
    }
    set.add(value);
    bytes += size;
  };

  return {
    id(value: string): string {
      if (value === REDACTED || redactAll || !/^[\w.:[\]-]{1,100}$/u.test(value)) {
        return REDACTED;
      }
      return mentionsSecret(exact, value) || mentionsName(names, value) ? REDACTED : value;
    },
    remember(values: Partial<PrivateValues>): void {
      const { credentials = [], farmNumbers = [] } = values;
      for (const value of [...credentials, ...farmNumbers].filter((entry) => isString(entry))) {
        rememberPattern(exact, value.toLowerCase());
      }
      for (const name of namePatterns(values)) {
        rememberPattern(names, name);
      }
    },
  };
};

export { createDiagnosticRedaction };
export type { PrivateValues };
