import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter, Builder } from "@sveltejs/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { requireFixture } from "#lib/test-utils/require-fixture.js";

import { CSP_DIRECTIVES } from "../security/csp-directives.js";
import { serializeCsp } from "../security/security-headers.js";
import { HEADERS_LINE_LIMIT, renderHeadersFile, withHeadersFile } from "./headers-file.js";

const PRODUCTION_CSP = serializeCsp(CSP_DIRECTIVES);

// `printf '<code>' | openssl dgst -sha256 -binary | base64`
const START_EN = "sha256-KQ36U2BJQw7Wktunf6gqHkmGb+CzAFKA+nx9sLFgmBY=";
const START_JA = "sha256-xL1MueaTMvNjk23BDK9GezjjqQAlwRiRBDAY7rRUET4=";

const page = (pagePath: string, startScript: string) => ({
  html: `<html><head><script>${startScript}</script></head></html>`,
  path: pagePath,
});

describe(renderHeadersFile, () => {
  it("applies the CSP and every security header to all routes", () => {
    expect(renderHeadersFile(CSP_DIRECTIVES).split("\n")).toStrictEqual([
      "# Generated at build time from src/lib/security/. Do not edit; it is not committed.",
      "/*",
      `  Content-Security-Policy: ${PRODUCTION_CSP}`,
      "  Permissions-Policy: camera=(self), geolocation=(), microphone=(), payment=(), usb=()",
      "  Referrer-Policy: strict-origin-when-cross-origin",
      "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
      "  X-Content-Type-Options: nosniff",
      "",
      "/licenses.txt",
      "  Content-Type: text/plain; charset=utf-8",
      "",
    ]);
  });

  it("gives each prerendered route one rule that replaces the CSP with its scripts' hashes", () => {
    const lines = renderHeadersFile(CSP_DIRECTIVES, [
      page("/en/data", 'start("en")'),
      page("/ja/data", 'start("ja")'),
    ]).split("\n");

    const rule = lines.indexOf("/:locale/data");

    expect(rule).toBeGreaterThan(0);
    expect(lines[rule + 1]).toBe("  ! Content-Security-Policy");

    const policy = requireFixture(lines[rule + 2], "Missing per-route CSP").replace(
      "  Content-Security-Policy: ",
      "",
    );

    expect(policy).toBe(
      PRODUCTION_CSP.replace(
        "https://challenges.cloudflare.com; style-src",
        `https://challenges.cloudflare.com '${START_EN}' '${START_JA}'; style-src`,
      ),
    );
    // A `<meta>` policy can't carry it, so the header must.
    expect(policy).toContain("frame-ancestors 'none'");
    // Only the CSP is replaced; the `/*` rule's other headers still apply once.
    expect(lines.filter((line) => line.includes("X-Content-Type-Options"))).toHaveLength(1);
  });

  it("keeps a locale home's literal path, since `/:locale` would match top-level files", () => {
    const lines = renderHeadersFile(CSP_DIRECTIVES, [page("/en", 'start("en")')]).split("\n");

    expect(lines).toContain("/en");
    expect(lines).not.toContain("/:locale");
  });

  it("keeps unlocalized prerendered paths literal", () => {
    const lines = renderHeadersFile(CSP_DIRECTIVES, [page("/sitemap.xml", "")]).split("\n");

    expect(lines).toContain("/sitemap.xml");
  });

  it("allows the root page's script in the `/*` policy, since a `/` rule would apply first", () => {
    const lines = renderHeadersFile(CSP_DIRECTIVES, [
      page("/", 'start("en")'),
      page("/en", 'start("ja")'),
    ]).split("\n");

    expect(lines).not.toContain("/");
    expect(lines[2]).toContain(`'${START_EN}'`);

    // Workers applies matching rules in byte order, so a rule before `/*` couldn't detach its CSP.
    const patterns = lines.filter((line) => line.startsWith("/"));

    expect(
      patterns.toSorted((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))[0],
    ).toBe("/*");
    expect(lines[lines.indexOf("/en") + 2]).not.toContain(START_EN);
  });

  it("declares the license notices' charset, which Workers leaves out", () => {
    const lines = renderHeadersFile(CSP_DIRECTIVES).split("\n");

    expect(lines[lines.indexOf("/licenses.txt") + 1]).toBe(
      "  Content-Type: text/plain; charset=utf-8",
    );
  });

  it("refuses a line Cloudflare would reject", () => {
    const pages = Array.from({ length: 80 }, (_value, index) =>
      page(`/en/route${index % 2}`, `start(${index})`),
    );

    expect(() => renderHeadersFile(CSP_DIRECTIVES, pages)).toThrow(
      new RegExp(`caps lines at ${HEADERS_LINE_LIMIT}`, "u"),
    );
  });

  it("refuses more rules than Cloudflare allows", () => {
    const pages = Array.from({ length: 100 }, (_value, index) => page(`/en/route${index}`, ""));

    expect(() => renderHeadersFile(CSP_DIRECTIVES, pages)).toThrow(/caps it at 100/u);
  });
});

const adapterWithPrerenderedPage = (directory: string) => {
  const outputDirectory = directory;
  let seenByAdapter: string | undefined;
  const inner: Adapter = {
    adapt: vi.fn<() => void>(() => {
      seenByAdapter = readFileSync(path.join(outputDirectory, "_headers"), "utf8");
    }),
    name: "inner",
  };
  const builder = {
    prerendered: { pages: new Map([["/en/data", { file: "en/data.html" }]]) },
    writePrerendered(dest: string) {
      mkdirSync(path.join(dest, "en"), { recursive: true });
      writeFileSync(path.join(dest, "en", "data.html"), page("/en/data", 'start("en")').html);
      return [];
    },
  } as unknown as Builder;

  const adapter = withHeadersFile(inner, CSP_DIRECTIVES, outputDirectory);
  return { adapter, builder, inner, readSeenHeaders: () => seenByAdapter };
};

describe(withHeadersFile, () => {
  let directory: string | undefined;

  afterEach(() => {
    if (directory !== undefined) {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("writes _headers from the prerendered pages before the adapter reads it", async () => {
    directory = mkdtempSync(path.join(tmpdir(), "headers-file-"));
    const { adapter, builder, inner, readSeenHeaders } = adapterWithPrerenderedPage(directory);

    expect(adapter.name).toBe("inner");

    await adapter.adapt(builder);

    expect(inner.adapt).toHaveBeenCalledWith(builder);
    expect(readSeenHeaders()).toBe(
      renderHeadersFile(CSP_DIRECTIVES, [page("/en/data", 'start("en")')]),
    );
    expect(readSeenHeaders()).toContain(START_EN);
  });
});
