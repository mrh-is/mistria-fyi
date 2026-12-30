import type { DataComparison, DomainDiff } from "#scripts/game-update-report/compare-data";
import { SPRITE_KINDS, spriteKind } from "#scripts/game-update-report/sprites";
import type { SpriteCheck } from "#scripts/game-update-report/sprites";
import type { PendingUpload } from "#scripts/lib/r2-upload";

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

export { renderReport };
