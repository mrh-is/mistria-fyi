import "#scripts/lib/require-pinned-node";

import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** A log line's Unix timestamp & its text. */
type BuildLogLine = [timestamp: number, message: string];

interface BuildLogPage {
  result: { cursor?: string; lines?: BuildLogLine[] };
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Every log line of a Workers build. The API pages its logs, so this follows the cursor until a
 * page adds nothing. The token is optional, because a cloud agent's credential proxy may supply it.
 */
export async function fetchBuildLogs(
  url: string,
  apiToken: string | undefined,
  fetchImpl: FetchLike = fetch,
  cursor?: string,
): Promise<BuildLogLine[]> {
  const options: RequestInit = apiToken ? { headers: { Authorization: `Bearer ${apiToken}` } } : {};
  const query = cursor ? `?${new URLSearchParams({ cursor }).toString()}` : "";
  const response = await fetchImpl(`${url}${query}`, options);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Cloudflare returned HTTP ${response.status}: ${body}`);
  }

  const { result } = (await response.json()) as BuildLogPage;
  const lines = result.lines ?? [];
  if (lines.length === 0 || !result.cursor || result.cursor === cursor) return lines;
  return [...lines, ...(await fetchBuildLogs(url, apiToken, fetchImpl, result.cursor))];
}

/** `pnpm run cloudflare:logs -- <id>` passes the `--` through, so parse it as a separator. */
export function buildIdFromArgs(args: string[]): string {
  const { positionals } = parseArgs({ allowPositionals: true, args });
  const [buildId] = positionals;
  if (positionals.length !== 1 || !buildId) {
    throw new Error("Usage: pnpm run cloudflare:logs -- <build-uuid>");
  }
  return buildId;
}

/** Cloudflare's API reference shows seconds without saying so; accept milliseconds as well. */
const EARLIEST_MILLISECONDS = 1e11;

export function formatBuildLogs(lines: BuildLogLine[]): string {
  return lines
    .map(([timestamp, message]) => {
      const milliseconds = timestamp < EARLIEST_MILLISECONDS ? timestamp * 1000 : timestamp;
      return `${new Date(milliseconds).toISOString()} ${message}`;
    })
    .join("\n");
}

export function buildLogsUrl(accountId: string, buildId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/builds/builds/${encodeURIComponent(buildId)}/logs`;
}

async function main(): Promise<void> {
  const buildId = buildIdFromArgs(process.argv.slice(2));
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;

  if (!accountId) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID is not configured");
  }

  const url = buildLogsUrl(accountId, buildId);
  const lines = await fetchBuildLogs(url, process.env.CLOUDFLARE_API_TOKEN);
  console.log(formatBuildLogs(lines) || "Cloudflare returned no build-log lines.");
}

const entrypoint = process.argv[1];
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  try {
    await main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
