import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import QuickSettingsLanguagePicker from "#lib/components/quick-settings-language-picker.svelte";

const { select } = vi.hoisted(() => ({ select: vi.fn<(locale: string) => Promise<boolean>>() }));

vi.mock(import("#lib/stores/locale-preference.svelte.js"), () => ({
  localePreference: { select },
}));

const chooseLanguage = async (name: string): Promise<void> => {
  render(QuickSettingsLanguagePicker);
  await fireEvent.click(screen.getByRole("button", { name: "Choose language" }));
  await fireEvent.click(screen.getByRole("button", { name }));
};

describe("<QuickSettingsLanguagePicker>", () => {
  afterEach(() => {
    cleanup();
    select.mockReset();
  });

  it("explains, in the reader's language, why an undownloaded language can't open offline", async () => {
    select.mockResolvedValue(false);

    await chooseLanguage("简体中文 Beta translation");

    expect(select).toHaveBeenCalledWith("zh-Hans");
    await expect(screen.findByRole("status")).resolves.toHaveTextContent(
      "Go online to download the Simplified Chinese text, then try again.",
    );
  });

  it("shows no message when the switch goes ahead", async () => {
    select.mockResolvedValue(true);

    await chooseLanguage("日本語 Beta translation");

    expect(select).toHaveBeenCalledWith("ja");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
