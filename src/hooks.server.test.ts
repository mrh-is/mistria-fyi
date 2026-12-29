import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";

import { renderBarePathStub } from "#lib/i18n/bare-path-stub.js";
import { getLocale, inLocale } from "#lib/i18n/locale-runtime.js";

import { barePathStub, localizedHandle, securityHeaders } from "./hooks.server.js";

const makeEvent = (path: string, preference?: string): RequestEvent =>
  ({
    cookies: { get: () => preference },
    request: new Request(`https://mistria-fyi.test${path}`),
    url: new URL(`https://mistria-fyi.test${path}`),
  }) as unknown as RequestEvent;

describe("request locale", () => {
  it("keeps overlapping requests isolated and prefers the route locale over the cookie", async () => {
    const firstRequest = Promise.withResolvers<undefined>();
    const spanish = localizedHandle({
      event: makeEvent("/es/about", "ja"),
      resolve: async (_event, options) => {
        await firstRequest.promise;
        return new Response(
          await options?.transformPageChunk?.({ done: true, html: `${getLocale()} %lang% %dir%` }),
        );
      },
    });
    const japanese = await localizedHandle({
      event: makeEvent("/unknown", "ja"),
      resolve: async () => {
        const override = inLocale("en", () => [
          getLocale(),
          inLocale("fr", getLocale),
          getLocale(),
        ]);
        await Promise.resolve();
        return new Response([...override, getLocale()].join(" "));
      },
    });
    firstRequest.resolve(undefined);

    await expect(japanese.text()).resolves.toBe("en fr en ja");

    const spanishResponse = await spanish;

    await expect(spanishResponse.text()).resolves.toBe("es es ltr");
  });

  it("restores the request locale when a synchronous lookup throws", async () => {
    const response = await localizedHandle({
      event: makeEvent("/es/about"),
      resolve: () => {
        expect(() =>
          inLocale("en", () => {
            throw new Error("Missing catalog");
          }),
        ).toThrow("Missing catalog");

        return Promise.resolve(new Response(getLocale()));
      },
    });

    await expect(response.text()).resolves.toBe("es");
  });
});

const PASS_THROUGH = new Response("pass-through");

describe("barePathStub", () => {
  it("passes through a path that already has a locale prefix", async () => {
    const resolve = vi.fn<() => Promise<Response>>().mockResolvedValue(PASS_THROUGH);
    const response = await barePathStub({
      event: makeEvent("/en/almanac"),
      resolve,
    });

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(response).toBe(PASS_THROUGH);
  });

  it("passes through /api and /sitemap.xml unmodified", async () => {
    const resolve = vi.fn<() => Promise<Response>>().mockResolvedValue(PASS_THROUGH);

    await barePathStub({ event: makeEvent("/api/feedback"), resolve });
    await barePathStub({ event: makeEvent("/sitemap.xml"), resolve });

    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["/zh-hans/almanac", "/zh-Hans/almanac"],
    ["/ZH-HANT", "/zh-Hant"],
    ["/EN/villagers?x=1", "/en/villagers?x=1"],
  ])("permanently redirects the miscased locale in %s", async (path, location) => {
    const resolve = vi.fn<() => Promise<Response>>();
    const response = await barePathStub({ event: makeEvent(path), resolve });

    expect(resolve).not.toHaveBeenCalled();
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(location);
  });

  it.each(["/", "/almanac", "/data"])(
    "serves %s the same stub page the static build does",
    async (path) => {
      const resolve = vi.fn<() => Promise<Response>>();
      const response = await barePathStub({ event: makeEvent(`${path}?q=1`), resolve });

      expect(resolve).not.toHaveBeenCalled();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      await expect(response.text()).resolves.toBe(renderBarePathStub(path));
    },
  );

  it("leaves an unknown bare path to the not-found page", async () => {
    const resolve = vi.fn<() => Promise<Response>>().mockResolvedValue(PASS_THROUGH);
    const response = await barePathStub({ event: makeEvent("/characters"), resolve });

    expect(response).toBe(PASS_THROUGH);
  });
});

describe("securityHeaders", () => {
  it("adds the security headers to server-rendered responses", async () => {
    const response = await securityHeaders({
      event: makeEvent("/en/almanac"),
      resolve: vi.fn<() => Promise<Response>>().mockResolvedValue(new Response("page")),
    });

    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("Permissions-Policy")).toContain("camera=(self)");
    expect(response.headers.get("Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });
});
