import { fireEvent, render, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import VillagerRecordHarness from "#lib/components/villager-record.test-harness.svelte";
import { villagerSpriteUrl } from "#lib/sprites/sprite-url.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { Villager, VillagerId } from "#lib/types/tracker-data.js";

const adelineId = "adeline" as VillagerId;
const balorId = "balor" as VillagerId;
const adeline: Villager = {
  birthday: { day: 3, season: "spring" },
  dateable: true,
};
const balor: Villager = {
  birthday: { day: 10, season: "summer" },
};

const renderUnmetAdeline = () => {
  userState.setHeartLevel(adelineId, 6);
  const view = render(VillagerRecordHarness, {
    id: adelineId,
    name: "Adeline",
    spoilered: true,
    villager: adeline,
  });

  return view;
};

const renderKnownAdeline = () => {
  userState.setHeartLevel(adelineId, 8);

  const view = render(VillagerRecordHarness, {
    id: adelineId,
    name: "Adeline",
    villager: adeline,
  });
  return view;
};

describe("<VillagerRecord> identity & accessibility", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
    // The happy-dom environment never loads images, so it reports every one as finished; a browser's
    // image is still loading when the record mounts.
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  });

  it("shows adeline’s name, birthday, & decorative sprite", () => {
    const view = renderKnownAdeline();

    expect(view.getByText("Adeline")).toBeInTheDocument();

    expect(view.getByText("SPR 03")).toHaveAccessibleName("Birthday: Spring 3");

    expect(view.container.querySelector("img")).toHaveAttribute(
      "src",
      villagerSpriteUrl(adelineId),
    );

    expect(view.container.querySelector("img")).toHaveAttribute("alt", "");

    expect(view.container.querySelector("img")).toHaveAttribute("crossorigin", "anonymous");
  });

  it("shows ten decorative hearts with eight filled", () => {
    const view = renderKnownAdeline();

    expect(view.container.querySelectorAll("[data-villager-mark]")).toHaveLength(10);

    expect(view.container.querySelectorAll("[data-villager-mark] button")).toHaveLength(0);

    expect(view.container.querySelectorAll('[data-villager-mark-filled="true"]')).toHaveLength(8);

    expect(
      view.getByRole("group", { name: "Adeline relationship level, 8 of 10" }),
    ).toBeInTheDocument();
  });

  it("offers heart controls & both relationship choices for adeline", () => {
    const view = renderKnownAdeline();

    expect(view.getByRole("button", { name: "Decrease Adeline hearts" })).toBeEnabled();

    expect(view.getByRole("button", { name: "Increase Adeline hearts" })).toBeEnabled();

    expect(view.getByRole("button", { name: "Best Friend" })).toBeInTheDocument();

    expect(view.getByRole("button", { name: "Start dating" })).toBeInTheDocument();
  });

  it("falls back to a stable initial when the sprite image fails to load", async () => {
    const absent = render(VillagerRecordHarness, { id: balorId, name: "Balor", villager: balor });
    const absentImage = requireFixture(
      absent.container.querySelector("img"),
      "Expected Villager icon image",
    );
    await fireEvent.error(absentImage);

    expect(absent.getByTestId("villager-icon-fallback")).toHaveTextContent("B");

    const failed = render(VillagerRecordHarness, {
      id: adelineId,
      name: "Adeline",
      villager: adeline,
    });
    const image = failed.container.querySelector("img");
    const requiredImage = requireFixture(image, "Expected Villager icon image");
    await fireEvent.error(requiredImage);

    expect(
      failed.container.querySelector('[data-testid="villager-icon-fallback"]'),
    ).toHaveTextContent("A");
  });

  it("falls back for a sprite that failed before hydration", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    const view = render(VillagerRecordHarness, { id: balorId, name: "Balor", villager: balor });

    expect(view.getByTestId("villager-icon-fallback")).toHaveTextContent("B");
  });
});

describe("<VillagerRecord> identity & progress spoilers", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
    // A browser is still loading the sprite when the record mounts.
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  });

  it("keeps an unmet villager’s identity concealed", () => {
    const view = renderUnmetAdeline();

    expect(view.getByRole("button", { name: "Reveal spoiler" })).toBeInTheDocument();
    expect(view.container.querySelector("img")).toHaveClass("villager-silhouette");
    expect(view.getByText("Birthday hidden")).toBeInTheDocument();
  });

  it("hides stored hearts & disables editing for an unmet villager", () => {
    const view = renderUnmetAdeline();

    expect(view.container.querySelectorAll('[data-villager-mark-filled="true"]')).toHaveLength(0);
    expect(
      view.getByRole("group", { name: "Hidden villager relationship level, 0 of 10" }),
    ).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Decrease hidden villager hearts" })).toBeDisabled();
    expect(view.queryByRole("button", { name: /Adeline hearts/u })).not.toBeInTheDocument();
  });

  it("shows the villager’s image & hearts after revealing the name", async () => {
    const view = renderUnmetAdeline();

    await fireEvent.click(view.getByRole("button", { name: "Reveal spoiler" }));

    expect(view.container.querySelector("img")).not.toHaveClass("villager-silhouette");
    expect(view.container.querySelector("img")).toHaveAttribute(
      "src",
      villagerSpriteUrl(adelineId),
    );
    expect(
      view.getByRole("group", { name: "Adeline relationship level, 6 of 10" }),
    ).toBeInTheDocument();
  });

  it("renders non-dateable marks without relationship decisions", () => {
    const view = render(VillagerRecordHarness, {
      compact: true,
      id: balorId,
      name: "Balor",
      villager: balor,
    });

    expect(view.container.querySelectorAll('[data-villager-mark-kind="platonic"]')).toHaveLength(
      10,
    );
    expect(view.container.querySelector("[data-villager-record]")).toHaveAttribute(
      "data-compact",
      "true",
    );
    expect(view.queryByText("Choose path")).not.toBeInTheDocument();
  });
});

const renderAdelineReadyForProposal = () => {
  userState.setHeartLevel(adelineId, 10);
  userState.setVillagerRelationship(adelineId, "romantic");
  const view = render(VillagerRecordHarness, {
    id: adelineId,
    name: "Adeline",
    villager: adeline,
  });

  expect(view.getByRole("button", { name: "Record proposal" })).toHaveAccessibleDescription(
    /Getting engaged moves everyone else/iu,
  );

  return view;
};

const recordProposalAndCheckFocus = async (
  view: Awaited<ReturnType<typeof renderAdelineReadyForProposal>>,
) => {
  await fireEvent.click(view.getByRole("button", { name: "Record proposal" }));
  const marriage = await view.findByRole("button", { name: "Record marriage" });

  expect(view.getByText("Engaged")).toBeInTheDocument();
  expect(marriage).not.toHaveAttribute("aria-describedby");
  expect(document.activeElement).toBe(marriage);

  return marriage;
};

const recordMarriageAndCheckFocus = async (
  view: Awaited<ReturnType<typeof renderAdelineReadyForProposal>>,
  marriage: HTMLElement,
) => {
  await fireEvent.click(marriage);
  const kids = await view.findByRole("button", { name: "Kids" });

  expect(view.getByRole("button", { name: "Child-free" })).toBeInTheDocument();
  expect(document.activeElement).toBe(kids);
};

describe("<VillagerRecord> relationship & heart controls", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
    // The happy-dom environment never loads images, so it reports every one as finished; a browser's
    // image is still loading when the record mounts.
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  });

  it("advances through only the next relationship decisions and preserves focus", async () => {
    const view = renderAdelineReadyForProposal();
    const marriage = await recordProposalAndCheckFocus(view);
    await recordMarriageAndCheckFocus(view, marriage);

    await fireEvent.click(view.getByRole("button", { name: "Child-free" }));
    await waitFor(() => {
      expect(view.getByText("Married · child-free")).toBeInTheDocument();
    });

    expect(document.activeElement).toBe(view.container.querySelector("[data-villager-record]"));
  });

  it("updates level only through bounded adjacent controls", async () => {
    const view = render(VillagerRecordHarness, {
      id: adelineId,
      name: "Adeline",
      villager: adeline,
    });
    const decrement = view.getByRole("button", { name: "Decrease Adeline hearts" });
    const increment = view.getByRole("button", { name: "Increase Adeline hearts" });

    expect(decrement).toBeDisabled();

    await fireEvent.click(increment);

    expect(
      view.getByRole("group", { name: "Adeline relationship level, 1 of 10" }),
    ).toBeInTheDocument();

    userState.setHeartLevel(adelineId, 10);
    await waitFor(() => {
      expect(increment).toBeDisabled();
    });
  });

  it("announces level changes through a status region, not the whole meter group", async () => {
    const view = render(VillagerRecordHarness, {
      id: adelineId,
      name: "Adeline",
      villager: adeline,
    });
    const group = view.getByRole("group", { name: /Adeline relationship level/u });

    expect(group).not.toHaveAttribute("aria-live");

    await fireEvent.click(view.getByRole("button", { name: "Increase Adeline hearts" }));

    expect(view.getByRole("status")).toHaveTextContent("Adeline relationship level, 1 of 10");
  });
});
