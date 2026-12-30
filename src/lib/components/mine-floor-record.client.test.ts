import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";

import MineFloorRecordHarness from "#lib/components/mine-floor-record.test-harness.svelte";
import type { MinesBiome, MinesBiomeId } from "#lib/types/tracker-data.js";

const biomes: MinesBiome[] = [
  { floors: { end: 20, start: 1 }, id: "upper_mines" as MinesBiomeId },
  { floors: { end: 40, start: 21 }, id: "tide_caverns" as MinesBiomeId },
  { floors: { end: 60, start: 41 }, id: "deep_earth" as MinesBiomeId },
];

const enterFloorAboveLimit = async (input: HTMLElement) => {
  await fireEvent.input(input, { target: { value: "100" } });
  await fireEvent.change(input);
};

const clearFloorInput = async (input: HTMLElement) => {
  await fireEvent.input(input, { target: { value: "" } });
  await fireEvent.change(input);
};

const renderFloorInTideCaverns = () => {
  const view = render(MineFloorRecordHarness, { biomes, initialFloor: 21 });
  return view;
};

describe("<MineFloorRecord>", () => {
  it("segments mine progress by biome & hides it from assistive technology", () => {
    const view = renderFloorInTideCaverns();

    const segments = view.container.querySelectorAll("[data-mine-biome-segment]");

    const progress = view.container.querySelectorAll("[data-mine-biome-progress]");

    expect(segments).toHaveLength(3);

    for (const segment of segments) {
      expect(segment).toHaveStyle("width: 33.33333333333333%");
    }

    expect([...progress].map((segment) => (segment as HTMLElement).style.width)).toStrictEqual([
      "100%",
      "5%",
      "0%",
    ]);

    expect(view.getByTestId("mine-survey")).toHaveAttribute("aria-hidden", "true");
  });

  it("shows the current biome & exposes floor controls without a slider", () => {
    const view = renderFloorInTideCaverns();

    expect(view.queryByTestId("mine-marker")).not.toBeInTheDocument();

    expect(view.getByText("The Tide Caverns")).toBeInTheDocument();

    expect(
      view.getByText("The Tide Caverns").compareDocumentPosition(view.getByTestId("mine-survey")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    expect(view.queryByRole("slider")).not.toBeInTheDocument();
  });

  it.each([
    { biome: "Upper Mines", floor: 20 },
    { biome: "The Tide Caverns", floor: 21 },
    { biome: "Deep Earth", floor: 60 },
  ])("names $biome at floor $floor", ({ biome, floor }) => {
    const view = render(MineFloorRecordHarness, { biomes, initialFloor: floor });

    expect(view.getByText(biome)).toBeInTheDocument();
    expect(view.getByRole("group", { name: `Mine floor, ${floor} of 60` })).toBeInTheDocument();
  });

  it("clamps direct edits and ignores empty or invalid values", async () => {
    const view = render(MineFloorRecordHarness, { biomes, initialFloor: 10 });
    const input = view.getByRole("spinbutton", { name: "Mine floor" });

    expect(input).toHaveAttribute("min", "0");
    expect(input).toHaveAttribute("max", "60");

    await enterFloorAboveLimit(input);

    expect(input).toHaveValue(60);
    expect(view.getByRole("button", { name: "Go down one floor" })).toBeDisabled();

    await clearFloorInput(input);

    expect(input).toHaveValue(60);
  });

  it("uses adjacent bounded controls and supports a compact record", async () => {
    const view = render(MineFloorRecordHarness, { biomes, compact: true, initialFloor: 0 });
    const up = view.getByRole("button", { name: "Go up one floor" });
    const down = view.getByRole("button", { name: "Go down one floor" });

    expect(up).toBeDisabled();
    expect(view.queryByTestId("mine-survey")).not.toBeInTheDocument();
    expect(view.container.querySelector("[data-mine-floor-record]")).toHaveAttribute(
      "data-compact",
      "true",
    );

    await fireEvent.click(down);

    expect(view.getByRole("group", { name: "Mine floor, 1 of 60" })).toBeInTheDocument();
  });
});
