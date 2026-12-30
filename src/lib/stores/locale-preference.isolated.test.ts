import type { goto as navigate } from "$app/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

import { localePreference } from "./locale-preference.svelte.js";

const { ensureLocaleCachedOffline, goto, rememberLocale } = vi.hoisted(() => ({
  ensureLocaleCachedOffline: vi.fn<(locale: string) => Promise<boolean | undefined>>(),
  goto: vi.fn<typeof navigate>(),
  rememberLocale: vi.fn<() => void>(),
}));

vi.mock(import("$app/navigation"), () => ({ goto }));
vi.mock(import("$app/state"), () => import("#lib/test-utils/page-stub.svelte.js"));
vi.mock(import("#lib/i18n/locale-runtime.js"), () => ({ rememberLocale }));
vi.mock(import("#lib/pwa/offline-locales.js"), () => ({ ensureLocaleCachedOffline }));

describe("the stored locale preference", () => {
  beforeEach(() => {
    pageStub.reset();
    pageStub.navigate("/ru/almanac");
    goto.mockReset();
    ensureLocaleCachedOffline.mockReset().mockResolvedValue(true);
    rememberLocale.mockReset();
  });

  it("persists the locale and client-navigates to the same page", async () => {
    await expect(localePreference.select("ja")).resolves.toBe(true);

    expect(ensureLocaleCachedOffline).toHaveBeenCalledWith("ja");
    expect(rememberLocale).toHaveBeenCalledWith("ja");
    expect(goto).toHaveBeenCalledWith("/ja/almanac");
  });

  it("stays put when the locale can't be fully downloaded (offline, not yet cached)", async () => {
    ensureLocaleCachedOffline.mockResolvedValue(false);

    await expect(localePreference.select("zh-Hans")).resolves.toBe(false);

    expect(rememberLocale).not.toHaveBeenCalled();
    expect(goto).not.toHaveBeenCalled();
  });

  it("switches without a service worker, which has no offline cache to consult", async () => {
    ensureLocaleCachedOffline.mockResolvedValue(undefined);

    await expect(localePreference.select("ko")).resolves.toBe(true);

    expect(goto).toHaveBeenCalledWith("/ko/almanac");
  });
});
