import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Stateful } from "#lib/utils/mutable.js";
import {
  IMMUTABLE_CACHE_CONTROL,
  findPendingUploads,
  listFiles,
  r2UploadOptionsFromEnv,
  r2UploadTree,
} from "#scripts/lib/r2-upload";
import type { R2UploadOptions, R2UploadTree } from "#scripts/lib/r2-upload";
import type { R2UploadIo } from "#scripts/lib/r2-upload/remote-status";
import { loadR2UploadSecrets, wranglerEnv } from "#scripts/lib/r2-upload/wrangler";
import type { WranglerResult } from "#scripts/lib/r2-upload/wrangler";

const directories: string[] = [];

const tearDown = () => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
};

/** A temporary tree of files, keyed by `/`-separated relative path. */
const tree = (files: Record<string, string>): string => {
  const directory = mkdtempSync(path.join(tmpdir(), "mistria-r2-upload-"));
  directories.push(directory);
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), contents);
  }
  return directory;
};

const md5 = (contents: string): string => createHash("md5").update(contents).digest("hex");

interface FakeIo extends R2UploadIo {
  errors: string[];
  lines: string[];
  puts: (readonly string[])[];
}

/**
 * Remote objects by bare URL (any query string ignored), as HEAD responses; Wrangler results are
 * consumed in order.
 */
const fakeIo = (
  remote: Partial<Record<string, Response>> = {},
  results: WranglerResult[] = [],
): Stateful<FakeIo> => {
  const io: Stateful<FakeIo> = {
    errors: [],
    fetch: (input) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      return Promise.resolve(
        remote[`${url.origin}${url.pathname}`]?.clone() ?? new Response(undefined, { status: 404 }),
      );
    },
    lines: [],
    log: (line) => {
      io.lines.push(line);
    },
    logError: (line) => {
      io.errors.push(line);
    },
    putObject: (args) => {
      io.puts.push(args);
      return Promise.resolve(results.shift() ?? { ok: true, output: "" });
    },
    puts: [],
    retryDelay: () => Promise.resolve(),
  };
  return io;
};

const options: R2UploadOptions = {
  bucket: "bucket",
  dryRun: false,
  force: false,
  hasUploadToken: true,
  origin: "https://assets.example",
  parallel: 2,
};

const sprites = (dir: string): R2UploadTree => ({
  cacheControl: "public, max-age=86400",
  contentType: "image/webp",
  dir,
  extension: ".webp",
  keyPrefix: "sprites/",
  skipMode: "etag",
});

describe(wranglerEnv, () => {
  afterEach(tearDown);

  it("hands R2_UPLOAD_TOKEN to Wrangler as its CLOUDFLARE_API_TOKEN", () => {
    expect(
      wranglerEnv({
        CLOUDFLARE_API_TOKEN: "builds-read",
        PATH: "/bin",
        R2_UPLOAD_TOKEN: "r2-admin",
      }),
    ).toStrictEqual({
      CLOUDFLARE_API_TOKEN: "r2-admin",
      PATH: "/bin",
      R2_UPLOAD_TOKEN: "r2-admin",
    });
  });

  it("drops an inherited CLOUDFLARE_API_TOKEN without an upload token", () => {
    expect(
      wranglerEnv({ CLOUDFLARE_API_TOKEN: "builds-read", PATH: "/bin", R2_UPLOAD_TOKEN: "" }),
    ).toStrictEqual({ PATH: "/bin", R2_UPLOAD_TOKEN: "" });
  });
});

const readUploadCredential = (reference: string) =>
  Promise.resolve(reference.includes("credential") ? "r2-admin" : "account-id");

describe(loadR2UploadSecrets, () => {
  afterEach(tearDown);

  it("fills the token & account ID from 1Password", async () => {
    const env: NodeJS.ProcessEnv = {};
    const read = vi.fn<(reference: string) => Promise<string>>(readUploadCredential);

    await loadR2UploadSecrets(env, read);

    expect(env).toStrictEqual({ CLOUDFLARE_ACCOUNT_ID: "account-id", R2_UPLOAD_TOKEN: "r2-admin" });
  });

  it("lets a nonempty environment value win over 1Password", async () => {
    const env: NodeJS.ProcessEnv = { CLOUDFLARE_ACCOUNT_ID: "", R2_UPLOAD_TOKEN: "from-shell" };
    const read = vi.fn<(reference: string) => Promise<string>>(readUploadCredential);

    await loadR2UploadSecrets(env, read);

    expect(env).toStrictEqual({
      CLOUDFLARE_ACCOUNT_ID: "account-id",
      R2_UPLOAD_TOKEN: "from-shell",
    });
  });
});

describe(r2UploadOptionsFromEnv, () => {
  afterEach(tearDown);

  it("defaults to the production bucket & origin", () => {
    expect(r2UploadOptionsFromEnv({})).toStrictEqual({
      bucket: "mistria-fyi-assets",
      dryRun: false,
      force: false,
      hasUploadToken: false,
      origin: "https://assets.mistria.fyi",
      parallel: 8,
    });
  });

  it("reads overrides, ignoring an invalid PARALLEL", () => {
    expect(
      r2UploadOptionsFromEnv({
        ASSET_ORIGIN: "http://localhost:8080",
        DRY_RUN: "1",
        FORCE: "1",
        PARALLEL: "zero",
        R2_BUCKET: "staging",
        R2_UPLOAD_TOKEN: "r2-admin",
      }),
    ).toStrictEqual({
      bucket: "staging",
      dryRun: true,
      force: true,
      hasUploadToken: true,
      origin: "http://localhost:8080",
      parallel: 8,
    });
  });
});

describe(listFiles, () => {
  afterEach(tearDown);

  it("lists nested files as sorted, `/`-separated relative paths", async () => {
    const dir = tree({ "b.webp": "", "items/a.webp": "", "items/deep/c.webp": "" });

    await expect(listFiles(dir)).resolves.toStrictEqual([
      "b.webp",
      "items/a.webp",
      "items/deep/c.webp",
    ]);
  });
});

describe(findPendingUploads, () => {
  afterEach(tearDown);

  it("lists new, changed, & unreachable files, never current ones, without uploading", async () => {
    const dir = tree({
      "items/changed.webp": "changed",
      "items/new.webp": "new",
      "items/same.webp": "same",
      "notes.txt": "x",
    });
    const io = fakeIo({
      "https://assets.example/sprites/items/changed.webp": new Response(undefined, {
        headers: { etag: `"${md5("old")}"` },
      }),
      "https://assets.example/sprites/items/same.webp": new Response(undefined, {
        headers: { etag: `"${md5("same")}"` },
      }),
    });

    await expect(findPendingUploads(sprites(dir), options, io)).resolves.toStrictEqual([
      { key: "sprites/items/changed.webp", status: "changed" },
      { key: "sprites/items/new.webp", status: "missing" },
    ]);
    expect(io.puts).toStrictEqual([]);
  });

  it("reports an unreachable origin as unknown instead of as a file to upload", async () => {
    const dir = tree({ "a.webp": "" });
    const io = fakeIo();
    io.fetch = () => Promise.reject(new TypeError("fetch failed"));

    await expect(findPendingUploads(sprites(dir), options, io)).resolves.toStrictEqual([
      { key: "sprites/a.webp", status: "unreachable" },
    ]);
  });

  it("reports a non-404 failure or a missing ETag as unreachable, never as missing", async () => {
    const dir = tree({ "a.webp": "a", "b.webp": "b", "c.webp": "c" });
    const io = fakeIo({
      "https://assets.example/sprites/a.webp": new Response(undefined, { status: 503 }),
      "https://assets.example/sprites/b.webp": new Response(undefined, { status: 403 }),
      "https://assets.example/sprites/c.webp": new Response(undefined, { status: 200 }),
    });

    await expect(findPendingUploads(sprites(dir), options, io)).resolves.toStrictEqual([
      { key: "sprites/a.webp", status: "unreachable" },
      { key: "sprites/b.webp", status: "unreachable" },
      { key: "sprites/c.webp", status: "unreachable" },
    ]);
    await expect(
      findPendingUploads({ ...sprites(dir), skipMode: "exists" }, options, io),
    ).resolves.toStrictEqual([
      { key: "sprites/a.webp", status: "unreachable" },
      { key: "sprites/b.webp", status: "unreachable" },
    ]);
  });

  it("bounds each check with a timeout signal", async () => {
    const dir = tree({ "a.webp": "a" });
    const io = fakeIo();
    const signals: (AbortSignal | null | undefined)[] = [];
    const { fetch } = io;
    io.fetch = (input, init) => {
      signals.push(init?.signal);
      return fetch(input, init);
    };

    await findPendingUploads(sprites(dir), options, io);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it("is empty when every object is current, & in exists mode when each exists", async () => {
    const dir = tree({ "a.webp": "a" });
    const io = fakeIo({
      "https://assets.example/sprites/a.webp": new Response(undefined, { status: 200 }),
    });

    await expect(
      findPendingUploads({ ...sprites(dir), skipMode: "exists" }, options, io),
    ).resolves.toStrictEqual([]);
  });
});

const fetchPastCachedEdge = (fetched: string[], input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : input.toString();
  fetched.push(url);
  const etag = md5(url.includes("?") ? "current" : "old");
  return Promise.resolve(new Response(undefined, { headers: { etag: `"${etag}"` } }));
};

describe("r2UploadTree: remote object checks", () => {
  afterEach(tearDown);

  it("uploads changed files, skips ones whose ETag matches, & ignores other extensions", async () => {
    const dir = tree({ "items/new.webp": "new", "items/same.webp": "same", "notes.txt": "x" });
    const io = fakeIo({
      "https://assets.example/sprites/items/same.webp": new Response(undefined, {
        headers: { etag: `"${md5("same")}"` },
      }),
    });

    await expect(r2UploadTree(sprites(dir), options, io)).resolves.toBe(true);

    expect(io.puts).toStrictEqual([
      [
        "r2",
        "object",
        "put",
        "bucket/sprites/items/new.webp",
        "--remote",
        "--file",
        path.join(dir, "items/new.webp"),
        "--content-type",
        "image/webp",
        "--cache-control",
        "public, max-age=86400",
      ],
    ]);
    expect(io.lines.toSorted()).toStrictEqual([
      "Done: 2 objects staged for bucket",
      "put  sprites/items/new.webp",
      "skip sprites/items/same.webp",
    ]);
  });

  it("re-uploads a file whose remote ETag differs", async () => {
    const dir = tree({ "a.webp": "changed" });
    const io = fakeIo({
      "https://assets.example/sprites/a.webp": new Response(undefined, {
        headers: { etag: `"${md5("old")}"` },
      }),
    });
    await r2UploadTree(sprites(dir), options, io);

    expect(io.puts).toHaveLength(1);
  });

  it("checks ETags past a stale edge copy of the bare URL", async () => {
    const dir = tree({ "a.webp": "current" });
    const io = fakeIo();
    const fetched: string[] = [];
    io.fetch = (input) => fetchPastCachedEdge(fetched, input);

    await r2UploadTree(sprites(dir), options, io);
    await r2UploadTree(sprites(dir), options, io);

    expect(io.puts).toStrictEqual([]);
    // Each check gets its own cache key, so a check can't hit an edge copy cached by an earlier one.
    expect(new Set(fetched).size).toBe(2);
  });

  it("skips an existing object in exists mode, with the immutable policy by default", async () => {
    const dir = tree({ "f/1.woff2": "", "f/2.woff2": "" });
    const io = fakeIo({ "https://assets.example/fonts/f/1.woff2": new Response(undefined) });
    const fonts: R2UploadTree = {
      contentType: "font/woff2",
      dir,
      extension: ".woff2",
      keyPrefix: "fonts/",
      skipMode: "exists",
    };

    await r2UploadTree(fonts, options, io);

    expect(io.puts.map((args) => args[3])).toStrictEqual(["bucket/fonts/f/2.woff2"]);
    expect(io.puts[0]?.at(-1)).toBe(IMMUTABLE_CACHE_CONTROL);
  });
});

describe("r2UploadTree: upload modes & retries", () => {
  afterEach(tearDown);

  it("uploads everything with force & nothing with a dry run", async () => {
    const dir = tree({ "a.webp": "same" });
    const remote = {
      "https://assets.example/sprites/a.webp": new Response(undefined, {
        headers: { etag: md5("same") },
      }),
    };

    const forced = fakeIo(remote);
    await r2UploadTree(sprites(dir), { ...options, force: true }, forced);

    expect(forced.puts).toHaveLength(1);

    const dryRun = fakeIo();
    await r2UploadTree(sprites(dir), { ...options, dryRun: true }, dryRun);

    expect(dryRun.puts).toStrictEqual([]);
    expect(dryRun.lines).toContain("would put sprites/a.webp");
  });

  it("refuses to upload without R2_UPLOAD_TOKEN rather than falling back to wrangler login", async () => {
    const dir = tree({ "a.webp": "" });
    const io = fakeIo();

    await expect(
      r2UploadTree(sprites(dir), { ...options, hasUploadToken: false }, io),
    ).resolves.toBe(false);

    expect(io.puts).toStrictEqual([]);
    expect(io.lines).toStrictEqual([]);
    expect(io.errors).toStrictEqual([
      "R2_UPLOAD_TOKEN is not set in the environment or 1Password; uploads never fall back to wrangler login. Set it up per docs/machine-setup.md (R2 upload token), or preview with DRY_RUN=1.",
    ]);
  });

  it("previews without R2_UPLOAD_TOKEN", async () => {
    const dir = tree({ "a.webp": "" });
    const io = fakeIo();

    await expect(
      r2UploadTree(sprites(dir), { ...options, dryRun: true, hasUploadToken: false }, io),
    ).resolves.toBe(true);

    expect(io.lines).toContain("would put sprites/a.webp");
  });

  it("treats an unreachable origin as not current", async () => {
    const dir = tree({ "a.webp": "" });
    const io = fakeIo();
    io.fetch = () => Promise.reject(new TypeError("fetch failed"));
    await r2UploadTree(sprites(dir), options, io);

    expect(io.puts).toHaveLength(1);
  });

  it("retries a failed put, then reports Wrangler's last output", async () => {
    const dir = tree({ "a.webp": "", "b.webp": "" });
    const failure = { ok: false, output: "fetch failed\nretry later\n" };
    const io = fakeIo({}, [failure, failure, failure]);

    await expect(r2UploadTree(sprites(dir), { ...options, parallel: 1 }, io)).resolves.toBe(false);

    expect(io.puts.map((args) => args[3])).toStrictEqual([
      "bucket/sprites/a.webp",
      "bucket/sprites/a.webp",
      "bucket/sprites/a.webp",
      "bucket/sprites/b.webp",
    ]);
    expect(io.errors).toStrictEqual([
      "FAILED sprites/a.webp",
      "  wrangler: fetch failed",
      "  wrangler: retry later",
      "Some uploads failed; rerun to retry them.",
    ]);
    expect(io.lines).toStrictEqual(["put  sprites/b.webp"]);
  });
});
