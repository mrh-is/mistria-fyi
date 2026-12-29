import { describe, expect, it, vi } from "vitest";

import {
  buildIdFromArgs,
  buildLogsUrl,
  fetchBuildLogs,
  formatBuildLogs,
} from "./cloudflare-build-logs.js";

describe("buildIdFromArgs", () => {
  it("skips the `--` separator that `pnpm run cloudflare:logs -- <id>` passes through", () => {
    expect(buildIdFromArgs(["--", "build-id"])).toBe("build-id");
  });

  it("accepts the ID without a separator", () => {
    expect(buildIdFromArgs(["build-id"])).toBe("build-id");
  });

  it("requires exactly one build ID", () => {
    expect(() => buildIdFromArgs([])).toThrow("Usage:");
    expect(() => buildIdFromArgs(["--"])).toThrow("Usage:");
    expect(() => buildIdFromArgs(["one", "two"])).toThrow("Usage:");
  });
});

describe("buildLogsUrl", () => {
  it("targets the configured account & build", () => {
    expect(buildLogsUrl("account-id", "build-id")).toBe(
      "https://api.cloudflare.com/client/v4/accounts/account-id/builds/builds/build-id/logs",
    );
  });

  it("escapes path segments", () => {
    expect(buildLogsUrl("account/id", "build id")).toContain(
      "/accounts/account%2Fid/builds/builds/build%20id/logs",
    );
  });
});

describe("fetchBuildLogs", () => {
  it("sends a configured token without requiring one for a credential proxy", async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(() =>
      Promise.resolve(Response.json({ result: { lines: [] } })),
    );

    await fetchBuildLogs("https://example.com/logs", "token", { fetchImpl: fetchMock });

    expect(fetchMock).toHaveBeenCalledWith("https://example.com/logs", {
      headers: { Authorization: "Bearer token" },
    });

    await fetchBuildLogs("https://example.com/logs", undefined, { fetchImpl: fetchMock });

    expect(fetchMock).toHaveBeenLastCalledWith("https://example.com/logs", {});
  });

  it("follows the cursor until a page adds no lines", async () => {
    const pages = [
      { cursor: "a+b", lines: [[1, "one"]] },
      { cursor: "c", lines: [[2, "two"]] },
      { cursor: "d", lines: [] },
    ];
    const fetchMock = vi.fn<(_url: string) => Promise<Response>>((_url) =>
      Promise.resolve(Response.json({ result: pages.shift() })),
    );

    await expect(
      fetchBuildLogs("https://example.com/logs", undefined, { fetchImpl: fetchMock }),
    ).resolves.toStrictEqual([
      [1, "one"],
      [2, "two"],
    ]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toStrictEqual([
      "https://example.com/logs",
      "https://example.com/logs?cursor=a%2Bb",
      "https://example.com/logs?cursor=c",
    ]);
  });

  it("stops when a cursor repeats", async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(() =>
      Promise.resolve(Response.json({ result: { cursor: "same", lines: [[1, "one"]] } })),
    );

    await fetchBuildLogs("https://example.com/logs", undefined, { fetchImpl: fetchMock });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces the Cloudflare response when a request fails", async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(() =>
      Promise.resolve(new Response("forbidden", { status: 403 })),
    );

    await expect(
      fetchBuildLogs("https://example.com/logs", undefined, { fetchImpl: fetchMock }),
    ).rejects.toThrow("Cloudflare returned HTTP 403: forbidden");
  });
});

describe("formatBuildLogs", () => {
  it("prints one timestamped line per entry, from seconds or milliseconds", () => {
    expect(
      formatBuildLogs([
        [1_790_510_400, "Cloning repository"],
        [1_790_510_460_000, "Build complete"],
      ]),
    ).toBe("2026-09-27T12:00:00.000Z Cloning repository\n2026-09-27T12:01:00.000Z Build complete");
  });
});
