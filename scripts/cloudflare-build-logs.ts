import "#scripts/lib/require-pinned-node";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { hasText } from "#lib/utils/has-text.ts";
import { MS_PER_SECOND } from "#lib/utils/units.ts";
import { arrayOf, nullable, number, object, optional, string } from "#scripts/lib/check-json";
import type { Check } from "#scripts/lib/check-json";

/** A log line's Unix timestamp & its text. */
type BuildLogLine = readonly [timestamp: number, message: string];

interface BuildLogPage {
  readonly result: {
    readonly cursor?: null | string;
    readonly lines?: null | readonly BuildLogLine[];
  };
}

const buildLogLine: Check<BuildLogLine> = (value, path) => {
  const entries = Array.isArray(value) ? value : [];
  return [number(entries[0], `${path}[0]`), string(entries[1], `${path}[1]`)];
};

const buildLogLines = nullable(arrayOf(buildLogLine));
const nullableString = nullable(string);
const buildLogPage = object<BuildLogPage>({
  result: object<BuildLogPage["result"]>({
    cursor: optional(nullableString),
    lines: optional(buildLogLines),
  }),
});

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface BuildLogRequest {
  readonly cursor?: string;
  readonly fetchImpl?: FetchLike;
}

/**
 * Every log line of a Workers build. The API pages its logs, so this follows the cursor until a
 * page adds nothing. The token is optional, because a cloud agent's credential proxy may supply it.
 */
const fetchBuildLogs = async (
  url: string,
  apiToken: string | undefined,
  { fetchImpl = fetch, cursor }: BuildLogRequest = {},
): Promise<readonly BuildLogLine[]> => {
  const query = hasText(cursor) ? `?${new URLSearchParams({ cursor }).toString()}` : "";
  const response = await fetchImpl(
    `${url}${query}`,
    hasText(apiToken) ? { headers: { Authorization: `Bearer ${apiToken}` } } : {},
  );
  if (!response.ok) {
    throw new Error(`Cloudflare returned HTTP ${response.status}: ${await response.text()}`);
  }

  const { result } = buildLogPage(await response.json(), "build logs");
  const lines = result.lines ?? [];
  if (lines.length === 0 || !hasText(result.cursor) || result.cursor === cursor) {
    return lines;
  }
  return [...lines, ...(await fetchBuildLogs(url, apiToken, { cursor: result.cursor, fetchImpl }))];
};

/** `pnpm run cloudflare:logs -- <id>` passes the `--` through, so parse it as a separator. */
const buildIdFromArgs = (args: readonly string[]): string => {
  const { positionals } = parseArgs({ allowPositionals: true, args });
  const [buildId] = positionals;
  if (positionals.length !== 1 || !buildId) {
    throw new Error("Usage: pnpm run cloudflare:logs -- <build-uuid>");
  }
  return buildId;
};

/** The API sends milliseconds, but its reference shows seconds; accept both. */
const EARLIEST_MILLISECONDS = 1e11;

const formatBuildLogs = (lines: readonly BuildLogLine[]): string =>
  lines
    .map(([timestamp, message]) => {
      const milliseconds =
        timestamp < EARLIEST_MILLISECONDS ? timestamp * MS_PER_SECOND : timestamp;
      return `${new Date(milliseconds).toISOString()} ${message}`;
    })
    .join("\n");

const buildLogsUrl = (accountId: string, buildId: string): string =>
  `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/builds/builds/${encodeURIComponent(buildId)}/logs`;

const main = async (): Promise<void> => {
  const buildId = buildIdFromArgs(process.argv.slice(2));
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;

  if (!hasText(accountId)) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID is not configured");
  }

  const url = buildLogsUrl(accountId, buildId);
  const lines = await fetchBuildLogs(url, process.env.CLOUDFLARE_API_TOKEN);
  console.log(formatBuildLogs(lines) || "Cloudflare returned no build-log lines.");
};

const [, entrypoint] = process.argv;
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  try {
    await main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

export { buildIdFromArgs, buildLogsUrl, fetchBuildLogs, formatBuildLogs };
