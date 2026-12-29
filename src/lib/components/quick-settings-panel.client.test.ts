import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";

import QuickSettingsPanel from "#lib/components/quick-settings-panel.svelte";
import { userState } from "#lib/stores/user-state.svelte.js";

const openLanguageMenu = async () => {
  render(QuickSettingsPanel);

  await fireEvent.click(screen.getByRole("button", { name: "Choose language" }));
};

describe("<QuickSettingsPanel>", () => {
  it("groups compact links to the data and About pages", () => {
    const { container } = render(QuickSettingsPanel);

    expect(screen.getByRole("link", { name: "Data" })).toHaveAttribute("href", "/en/data");
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("href", "/en/about");
    expect(container.querySelector(".quick-settings__links")?.children).toHaveLength(2);
  });

  it("opens the language menu with English marked current", async () => {
    await openLanguageMenu();

    expect(screen.getByRole("button", { name: "Choose language" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-current", "true");
  });

  it.each(["日本語", "简体中文", "繁體中文", "Español", "Français", "한국어", "Русский"])(
    "lists %s by its native name as a beta translation",
    async (name) => {
      await openLanguageMenu();

      expect(screen.getByRole("button", { name: `${name} Beta translation` })).toBeVisible();
    },
  );

  it("returns the spoiler toggle to off when confirmation is canceled", async () => {
    render(QuickSettingsPanel);

    const spoilers = screen.getByRole("switch", { name: "Show spoilers?" });
    await fireEvent.click(spoilers);

    await expect(screen.findByRole("dialog")).resolves.toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Never mind" }));

    await waitFor(() => {
      expect(spoilers).not.toBeChecked();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    expect(userState.state.showSpoilers).toBe(false);
  });
});
