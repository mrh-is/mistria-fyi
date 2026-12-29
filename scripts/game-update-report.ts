import "#scripts/lib/require-pinned-node";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { TrackerData } from "#lib/types/tracker-data.js";
import { TRACKER_DATA_PATH, readAtRef } from "#scripts/data-diff";
import { findPendingUploads, listFiles, r2UploadOptionsFromEnv } from "#scripts/lib/r2-upload";
import type { PendingUpload, R2UploadTree } from "#scripts/lib/r2-upload";
import { SPRITE_CACHE_CONTROL } from "#scripts/sprites/upload-sprites";

/**
 * The game-update review report (#121), run as
 * `pnpm run game-update:report -- <baseline-ref> [--skip-sprites] [--out=<file>]`.
 *
 * It compares the tracker data at a baseline Git ref with the working copy & prints, as markdown
 * for the PR comment `docs/game-version-update-protocol.md` requires: the ID inventory by domain
 * (additions & removals), the contract-key changes (top-level keys & each domain's entity fields),
 * & the sprite deltas from the upload dry run. It exits 1 while that dry run lists pending
 * objects, so a report that exits 0 also proves production has every staged sprite. Renames are not
 * inferred: the protocol requires evidence, so the reviewer pairs removals with additions.
 */

type Entries = ReadonlyMap<string, unknown>;

interface Domain {
  entries: (data: Record<string, unknown>) => Entries;
  name: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The keys of a record-of-entities. Absent is empty (an older version may lack a domain). */
const record = (value: unknown, label: string): Record<string, unknown> => {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    throw new Error(`Expected ${label} to be an object of entries.`);
  }
  return value;
};

const entriesOf = (value: unknown, label: string): Entries =>
  new Map(Object.entries(record(value, label)));

/** A string ID, or a throw: a missing or non-string ID would otherwise collapse to "undefined". */
const idOf = (value: unknown, label: string): string => {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Expected ${label} to be a non-empty string ID.`);
  }
  return value;
};

/** Builds a domain's entries, throwing on a repeated ID rather than silently keeping the last. */
const uniqueEntries = (rows: Iterable<readonly [string, unknown]>, label: string): Entries => {
  const entries = new Map<string, unknown>();
  for (const [id, entry] of rows) {
    if (entries.has(id)) {
      throw new Error(`Expected each ${label} ID to be unique; ${id} repeats.`);
    }
    entries.set(id, entry);
  }
  return entries;
};

/** `parent/child` entries for each child record of `value`. */
const nested = (value: unknown, label: string, childPath: (child: unknown) => unknown): Entries => {
  const entries = new Map<string, unknown>();
  for (const [parentId, parent] of Object.entries(record(value, label))) {
    const children = childPath(parent);
    for (const [childId, child] of Object.entries(record(children, `${label}.${parentId}`))) {
      entries.set(`${parentId}/${childId}`, child);
    }
  }
  return entries;
};

const arrayOf = (value: unknown, label: string): unknown[] => {
  if (!Array.isArray(value)) {
    throw new TypeError(`Expected ${label} to be a list.`);
  }
  return value;
};

/** Mines biomes by ID; an older version without biomes has none. */
const minesBiomes = (data: Record<string, unknown>): Entries => {
  const { biomes } = record(data.mines, "mines");
  if (biomes === undefined) {
    return new Map();
  }
  return uniqueEntries(
    arrayOf(biomes, "mines.biomes").map((biome): [string, unknown] => [
      idOf(record(biome, "mines.biomes").id, "mines.biomes[].id"),
      biome,
    ]),
    "mines biome",
  );
};

/** `skill/perk` for every perk in every tier of every skill. */
const perks = (data: Record<string, unknown>): Entries =>
  uniqueEntries(
    Object.entries(record(data.skills, "skills")).flatMap(([skillId, skill]) =>
      arrayOf(
        record(skill, `skills.${skillId}`).perkTiers ?? [],
        `skills.${skillId}.perkTiers`,
      ).flatMap((tier) =>
        Object.entries(record(tier, `skills.${skillId}.perkTiers`)).map(
          ([perkId, perk]): [string, unknown] => [`${skillId}/${perkId}`, perk],
        ),
      ),
    ),
    "perk",
  );

/** `wing/set/item` for every item in every museum set. */
const museumSetMembers = (data: Record<string, unknown>): Entries =>
  uniqueEntries(
    [...nested(data.museum, "museum", (wing) => record(wing, "wing").sets)].flatMap(
      ([setPath, set]) =>
        arrayOf(record(set, `museum.${setPath}`).items, `museum.${setPath}.items`).map(
          (itemId): [string, unknown] => [
            `${setPath}/${idOf(itemId, `museum.${setPath}.items[]`)}`,
            itemId,
          ],
        ),
    ),
    "museum set member",
  );

interface AlmanacItem {
  category: string;
  entry: Record<string, unknown>;
  itemIds: string[];
}

const almanacItem = (category: string, item: unknown, label: string): AlmanacItem => {
  if (!isRecord(item) || !Array.isArray(item.itemIds) || item.itemIds.length === 0) {
    throw new Error(`Expected every ${label} entry to have item IDs.`);
  }
  const itemIds = item.itemIds.map((itemId) => idOf(itemId, `${label} item IDs`));
  return { category, entry: item, itemIds };
};

const almanacItems = (value: unknown, label: string): AlmanacItem[] =>
  Object.entries(record(value, label)).flatMap(([category, entry]) => {
    const { items } = record(entry, `${label}.${category}`);
    if (!Array.isArray(items)) {
      throw new TypeError(`Expected ${label}.${category}.items to be a list.`);
    }
    return items.map((item: unknown) => almanacItem(category, item, `${label}.${category}`));
  });

/**
 * The inventory domains, in the order the report lists them. An entry's ID is its key in the
 * tracker data, prefixed by its parent where it only has meaning inside one (`wing/set`).
 */
const DOMAINS: readonly Domain[] = [
  { entries: (data) => entriesOf(data.almanac, "almanac"), name: "almanac categories" },
  {
    // An entry's ID is its canonical (first) member, so a regrouping shows as a removal & addition.
    entries: (data) =>
      uniqueEntries(
        almanacItems(data.almanac, "almanac").map(
          ({ category, entry, itemIds }): [string, unknown] => [`${category}/${itemIds[0]}`, entry],
        ),
        "almanac entry",
      ),
    name: "almanac entries (canonical ID)",
  },
  {
    entries: (data) =>
      uniqueEntries(
        almanacItems(data.almanac, "almanac").flatMap(({ category, entry, itemIds }) =>
          itemIds.map((itemId): [string, unknown] => [`${category}/${itemId}`, entry]),
        ),
        "almanac member",
      ),
    name: "almanac members",
  },
  { entries: (data) => entriesOf(data.animals, "animals"), name: "animals" },
  {
    entries: (data) =>
      nested(data.animals, "animals", (animal) => record(animal, "animal").cosmetics),
    name: "animal cosmetics",
  },
  {
    entries: (data) =>
      uniqueEntries(
        Object.entries(record(data.animals, "animals")).flatMap(([animalId, animal]) => {
          const tiers = record(animal, `animals.${animalId}`).variantTiers;
          if (!Array.isArray(tiers)) {
            throw new TypeError(`Expected animals.${animalId}.variantTiers.`);
          }
          return tiers.flatMap((tier) =>
            Object.entries(record(tier, `animals.${animalId}.variantTiers`)).map(
              ([variantId, variant]): [string, unknown] => [`${animalId}/${variantId}`, variant],
            ),
          );
        }),
        "animal variant",
      ),
    name: "animal variants",
  },
  { entries: (data) => entriesOf(data.cosmetics, "cosmetics"), name: "cosmetics" },
  { entries: (data) => entriesOf(data.cosmeticSlots, "cosmeticSlots"), name: "cosmetic slots" },
  { entries: (data) => entriesOf(data.dates, "dates"), name: "dates" },
  { entries: (data) => entriesOf(data.festivals, "festivals"), name: "festivals" },
  { entries: (data) => entriesOf(data.items, "items"), name: "items" },
  { entries: minesBiomes, name: "mines biomes" },
  {
    entries: (data) => entriesOf(record(data.mines, "mines").spells, "mines.spells"),
    name: "mines spells",
  },
  {
    entries: (data) => entriesOf(record(data.mount, "mount").appearances, "mount.appearances"),
    name: "mount appearances",
  },
  { entries: (data) => entriesOf(data.museum, "museum"), name: "museum wings" },
  {
    entries: (data) => nested(data.museum, "museum", (wing) => record(wing, "wing").sets),
    name: "museum sets",
  },
  { entries: museumSetMembers, name: "museum set members" },
  {
    entries: (data) => entriesOf(record(data.pets, "pets").cosmetics, "pets.cosmetics"),
    name: "pet cosmetics",
  },
  {
    entries: (data) => entriesOf(record(data.pets, "pets").skins, "pets.skins"),
    name: "pet skins",
  },
  {
    entries: (data) => nested(data.quests, "quests", (quests) => quests),
    name: "quests (type/ID)",
  },
  { entries: (data) => entriesOf(data.recipes, "recipes"), name: "recipes" },
  { entries: (data) => entriesOf(data.skills, "skills"), name: "skills" },
  { entries: perks, name: "perks" },
  {
    entries: (data) => entriesOf(data.stations === undefined ? {} : data.stations, "stations"),
    name: "stations",
  },
  { entries: (data) => entriesOf(data.stores, "stores"), name: "stores" },
  {
    entries: (data) => entriesOf(data.treasureChestTiers, "treasureChestTiers"),
    name: "treasure chest tiers",
  },
  { entries: (data) => entriesOf(data.villagers, "villagers"), name: "villagers" },
];

/**
 * Where each top-level `TrackerData` key is accounted for: the inventory domains it feeds, or
 * "none" for values that are not collections of IDs. Typed against the contract, so adding a key
 * to `TrackerData` fails type checking until it is classified here.
 */
const COVERAGE = {
  almanac: ["almanac categories", "almanac entries (canonical ID)", "almanac members"],
  animals: ["animals", "animal cosmetics", "animal variants"],
  categoryVisibility: "none",
  cosmeticSlots: ["cosmetic slots"],
  cosmetics: ["cosmetics"],
  dates: ["dates"],
  festivals: ["festivals"],
  items: ["items"],
  mines: ["mines biomes", "mines spells"],
  mount: ["mount appearances"],
  museum: ["museum wings", "museum sets", "museum set members"],
  perkTierLevels: "none",
  pets: ["pet cosmetics", "pet skins"],
  pregnancyQuestByVillager: "none",
  questOrder: "none",
  quests: ["quests (type/ID)"],
  recipes: ["recipes"],
  renown: "none",
  skills: ["skills", "perks"],
  stations: ["stations"],
  stores: ["stores"],
  treasureChestTiers: ["treasure chest tiers"],
  version: "none",
  villagers: ["villagers"],
} as const satisfies Record<keyof TrackerData, "none" | readonly string[]>;

/** Top-level keys whose value is a container of domains, so a key added inside one shows. */
const CONTAINERS = [
  "mines",
  "mount",
  "pets",
  "quests",
] as const satisfies readonly (keyof TrackerData)[];

interface ContainerKeyDiff {
  added: string[];
  name: string;
  removed: string[];
}

interface DomainDiff {
  added: string[];
  baseCount: number;
  fieldsAdded: string[];
  fieldsRemoved: string[];
  headCount: number;
  name: string;
  removed: string[];
}

interface DataComparison {
  baseVersion: string;
  containers: ContainerKeyDiff[];
  domains: DomainDiff[];
  headVersion: string;
  topLevelAdded: string[];
  topLevelRemoved: string[];
}

/** Code-unit order, so the report never depends on the machine's locale. */
const sorted = (values: Iterable<string>): string[] =>
  [...values].toSorted((left, right) => {
    if (left < right) {
      return -1;
    }
    return left > right ? 1 : 0;
  });

const difference = (from: ReadonlySet<string>, other: ReadonlySet<string>): string[] =>
  sorted([...from].filter((value) => !other.has(value)));

/**
 * The union of the field names of every entry that is an object. A field already present on any
 * baseline entry never shows as added, even when it spreads to more entries.
 */
const fieldNames = (entries: Entries): Set<string> => {
  const names = new Set<string>();
  for (const value of entries.values()) {
    if (isRecord(value)) {
      for (const key of Object.keys(value)) {
        names.add(key);
      }
    }
  }
  return names;
};

const versionOf = (data: Record<string, unknown>): string =>
  typeof data.version === "string" ? data.version : "unknown";

const asRecord = (data: unknown, label: string): Record<string, unknown> => {
  if (!isRecord(data)) {
    throw new Error(`The ${label} tracker data is not an object.`);
  }
  return data;
};

/** The domain-by-domain comparison of two tracker data documents. */
const compareData = (base: unknown, head: unknown): DataComparison => {
  const baseData = asRecord(base, "baseline");
  const headData = asRecord(head, "candidate");
  const baseKeys = new Set(Object.keys(baseData));
  const headKeys = new Set(Object.keys(headData));
  const domains = DOMAINS.map((domain): DomainDiff => {
    const before = domain.entries(baseData);
    const after = domain.entries(headData);
    const beforeIds = new Set(before.keys());
    const afterIds = new Set(after.keys());
    const beforeFields = fieldNames(before);
    const afterFields = fieldNames(after);
    return {
      added: difference(afterIds, beforeIds),
      baseCount: before.size,
      fieldsAdded: difference(afterFields, beforeFields),
      fieldsRemoved: difference(beforeFields, afterFields),
      headCount: after.size,
      name: domain.name,
      removed: difference(beforeIds, afterIds),
    };
  });
  // A container new or gone at the top level is already reported there, so only shared ones count.
  const shared = CONTAINERS.filter((name) => baseKeys.has(name) && headKeys.has(name));
  const containers = shared.map((name): ContainerKeyDiff => {
    const before = new Set(Object.keys(record(baseData[name], name)));
    const after = new Set(Object.keys(record(headData[name], name)));
    return { added: difference(after, before), name, removed: difference(before, after) };
  });
  return {
    baseVersion: versionOf(baseData),
    containers,
    domains,
    headVersion: versionOf(headData),
    topLevelAdded: difference(headKeys, baseKeys),
    topLevelRemoved: difference(baseKeys, headKeys),
  };
};

/** The sprite check: skipped on request, or the objects the upload dry run would still send. */
type SpriteCheck =
  | { kind: "checked"; pending: PendingUpload[]; staged: number; unstaged: string[] }
  | { kind: "skipped" };

const SPRITE_KINDS = ["items", "villagers"] as const;

const spriteKind = (key: string): string => {
  for (const kind of SPRITE_KINDS) {
    if (key.startsWith(`sprites/${kind}/`)) {
      return kind;
    }
  }
  return "other";
};

const code = (value: string): string => `\`${value}\``;
const list = (values: readonly string[]): string => values.map((value) => code(value)).join(", ");
const signed = (added: number, removed: number): string =>
  `${added > 0 ? "+" : ""}${String(added)} / ${removed > 0 ? "-" : ""}${String(removed)}`;

const detail = (summary: string, values: readonly string[]): string =>
  `<details><summary>${summary}</summary>\n\n${list(values)}\n\n</details>`;

const domainSection = (domain: DomainDiff): string[] => [
  "",
  `#### ${domain.name} (${signed(domain.added.length, domain.removed.length)})`,
  ...(domain.added.length > 0
    ? ["", detail(`Added (${String(domain.added.length)})`, domain.added)]
    : []),
  ...(domain.removed.length > 0
    ? ["", detail(`Removed (${String(domain.removed.length)})`, domain.removed)]
    : []),
];

const inventorySection = ({ domains }: DataComparison): string[] => {
  const changed = domains.filter(({ added, removed }) => added.length > 0 || removed.length > 0);
  return [
    "### ID inventory by domain",
    "",
    "| Domain | Baseline | Candidate | Added | Removed |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...domains.map(
      ({ added, baseCount, headCount, name, removed }) =>
        `| ${name} | ${String(baseCount)} | ${String(headCount)} | ${String(added.length)} | ${String(removed.length)} |`,
    ),
    ...(changed.length === 0 ? ["", "No IDs were added or removed in any domain."] : []),
    ...changed.flatMap((domain) => domainSection(domain)),
  ];
};

const keyLine = (label: string, keys: readonly string[]): string[] =>
  keys.length > 0 ? [`- ${label}: ${list(keys)}`] : [];

const keySection = (comparison: DataComparison): string[] => {
  const keyChanges = [
    ...keyLine("Top-level keys added", comparison.topLevelAdded),
    ...keyLine("Top-level keys removed", comparison.topLevelRemoved),
    ...comparison.containers.flatMap(({ added, name, removed }) => [
      ...keyLine(`${code(name)} keys added`, added),
      ...keyLine(`${code(name)} keys removed`, removed),
    ]),
    ...comparison.domains.flatMap(({ fieldsAdded, fieldsRemoved, name }) => [
      ...keyLine(`${name}, entry fields added`, fieldsAdded),
      ...keyLine(`${name}, entry fields removed`, fieldsRemoved),
    ]),
  ];
  return [
    "### Contract-key changes",
    "",
    ...(keyChanges.length > 0 ? keyChanges : ["No top-level or entry-field keys changed."]),
  ];
};

const pendingRow = (kind: string, pending: readonly PendingUpload[]): string[] => {
  const ofKind = pending.filter((sprite) => spriteKind(sprite.key) === kind);
  const count = (status: PendingUpload["status"]): string =>
    String(ofKind.filter((sprite) => sprite.status === status).length);
  return ofKind.length === 0 ? [] : [`| ${kind} | ${count("missing")} | ${count("changed")} |`];
};

const pendingLines = (pending: readonly PendingUpload[], staged: number): string[] => {
  const keys = (status: PendingUpload["status"]): string[] =>
    pending.filter((sprite) => sprite.status === status).map((sprite) => sprite.key);
  return [
    `The upload dry run would still send ${String(pending.length)} of ${String(staged)} staged sprites. Upload them (\`pnpm run sprites:upload\`) before this report passes.`,
    "",
    "| Kind | New | Changed |",
    "| --- | ---: | ---: |",
    ...[...SPRITE_KINDS, "other"].flatMap((kind) => pendingRow(kind, pending)),
    "",
    detail("New (no object in production)", keys("missing")),
    "",
    detail("Changed (ETag differs; bump `spriteGeneration` in the same PR)", keys("changed")),
  ];
};

const spriteSection = (sprites: SpriteCheck): string[] => {
  if (sprites.kind === "skipped") {
    return ["The sprite dry run was skipped (`--skip-sprites`); production was not checked."];
  }
  const { pending, staged, unstaged } = sprites;
  return [
    ...(unstaged.length > 0
      ? [
          `Warning: ${String(unstaged.length)} added sprite IDs have no staged sprite, so the staging may be stale or partial (some items have no icon by design).`,
          "",
          detail("Added without a staged sprite", unstaged),
          "",
        ]
      : []),
    ...(pending.length === 0
      ? [
          `The upload dry run lists nothing to send: production has all ${String(staged)} staged sprites.`,
        ]
      : pendingLines(pending, staged)),
  ];
};

/** The report as GitHub-flavored markdown, ready to paste as the PR comment. */
const renderReport = (
  comparison: DataComparison,
  sprites: SpriteCheck,
  baseRef: string,
): string => {
  const lines = [
    "## Game update review report",
    "",
    `Tracker data ${code(comparison.baseVersion)} (${code(baseRef)}) to ${code(comparison.headVersion)} (working copy). Renames are not inferred: pair a removal with an addition only with evidence (see the update protocol).`,
    "",
    ...inventorySection(comparison),
    "",
    ...keySection(comparison),
    "",
    "### Sprite deltas",
    "",
    ...spriteSection(sprites),
  ];
  return `${lines.join("\n")}\n`;
};

interface ReportOptions {
  baseRef: string;
  /** Where to write the report as UTF-8; standard output when absent. */
  out?: string;
  skipSprites: boolean;
  spritesDirectory: string;
}

/** Whether the report passes: no pending sprite objects (a skipped check never fails). */
const reportPasses = (sprites: SpriteCheck): boolean =>
  sprites.kind === "skipped" || sprites.pending.length === 0;

const spriteTree = (directory: string): R2UploadTree => ({
  cacheControl: SPRITE_CACHE_CONTROL,
  contentType: "image/webp",
  dir: directory,
  extension: ".webp",
  keyPrefix: "sprites/",
  skipMode: "etag",
});

/** The staged sprite paths each added item & villager would need. */
const expectedSprites = (comparison: DataComparison): string[] =>
  SPRITE_KINDS.flatMap((kind) =>
    (comparison.domains.find((domain) => domain.name === kind)?.added ?? []).map(
      (id) => `${kind}/${id}.webp`,
    ),
  );

/** The staged sprites. The uploader refuses a tree with any other file, so this does too. */
const listStagedSprites = async (directory: string): Promise<string[]> => {
  const files = existsSync(directory) ? await listFiles(directory) : [];
  const nonWebp = files.filter((file) => !file.endsWith(".webp"));
  if (nonWebp.length > 0) {
    throw new Error(
      `${directory} contains non-.webp files, which the upload refuses: ${nonWebp.join(", ")}`,
    );
  }
  if (files.length === 0) {
    throw new Error(
      `No staged sprites in ${directory}; stage them with \`pnpm run pipeline -- <path> --sprites\` (gaming PC) or pass --skip-sprites.`,
    );
  }
  return files;
};

const checkSprites = async (
  directory: string,
  comparison: DataComparison,
): Promise<SpriteCheck> => {
  const staged = await listStagedSprites(directory);
  const stagedSet = new Set(staged);
  const unstaged = expectedSprites(comparison).filter((file) => !stagedSet.has(file));
  const pending = await findPendingUploads(spriteTree(directory), r2UploadOptionsFromEnv());
  const unreachable = pending.filter((sprite) => sprite.status === "unreachable");
  if (unreachable.length > 0) {
    throw new Error(
      `Could not check ${String(unreachable.length)} sprite objects against production (for example ${unreachable[0]?.key ?? ""}); check the network & retry.`,
    );
  }
  return { kind: "checked", pending, staged: staged.length, unstaged };
};

/** Parses `<baseline-ref> [--skip-sprites] [--sprites=<dir>] [--out=<file>]`; `undefined` when invalid. */
const parseArgs = (argv: readonly string[], root: string): ReportOptions | undefined => {
  const options: Omit<ReportOptions, "baseRef"> & Partial<ReportOptions> = {
    skipSprites: false,
    spritesDirectory: path.join(root, "pipeline", "output", "sprites"),
  };
  for (const arg of argv.filter((value) => value !== "--")) {
    if (arg === "--skip-sprites") {
      options.skipSprites = true;
    } else if (arg.startsWith("--out=")) {
      options.out = path.resolve(arg.slice("--out=".length));
    } else if (arg.startsWith("--sprites=")) {
      options.spritesDirectory = path.resolve(arg.slice("--sprites=".length));
    } else if (arg.startsWith("-") || options.baseRef !== undefined) {
      return undefined;
    } else {
      options.baseRef = arg;
    }
  }
  const { baseRef } = options;
  return baseRef === undefined ? undefined : { ...options, baseRef };
};

const USAGE =
  "Usage: pnpm run game-update:report -- <baseline-ref> [--skip-sprites] [--sprites=<dir>] [--out=<file>]";

const writeReport = (report: string, out: string | undefined): void => {
  if (out === undefined) {
    process.stdout.write(report);
  } else {
    writeFileSync(out, report, "utf8");
  }
};

const runReport = async (root: string, options: ReportOptions): Promise<number> => {
  const base = readAtRef(root, options.baseRef);
  const head = JSON.parse(readFileSync(path.join(root, TRACKER_DATA_PATH), "utf8")) as unknown;
  const comparison = compareData(base, head);
  const sprites: SpriteCheck = options.skipSprites
    ? { kind: "skipped" }
    : await checkSprites(options.spritesDirectory, comparison);
  writeReport(renderReport(comparison, sprites, options.baseRef), options.out);
  if (reportPasses(sprites)) {
    return 0;
  }
  console.error("Sprites are pending upload; the report fails until the dry run lists nothing.");
  return 1;
};

const main = async (): Promise<number> => {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const options = parseArgs(process.argv.slice(2), root);
  if (!options) {
    console.error(USAGE);
    return 2;
  }
  return runReport(root, options);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export { compareData, COVERAGE, DOMAINS, parseArgs, renderReport, reportPasses };
export type { ContainerKeyDiff, DataComparison, DomainDiff, ReportOptions, SpriteCheck };
