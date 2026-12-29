import { fireEvent, render } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";

import RankRecordHarness from "#lib/components/rank-record.test-harness.svelte";

describe("<RankRecord>", () => {
  it.each([
    {
      currentLevel: 10,
      expected: "completed",
      rank: { levels: { end: 9, start: 0 }, name: "Wood" },
    },
    {
      currentLevel: 14,
      expected: "current",
      name: "Stone",
      rank: { levels: { end: 19, start: 10 } },
    },
    {
      currentLevel: 10,
      expected: "upcoming",
      rank: { levels: { end: 29, start: 20 }, name: "Copper" },
    },
  ])("renders the $expected state without relying on color", ({ currentLevel, expected, rank }) => {
    const view = render(RankRecordHarness, { currentLevel, rank });

    expect(view.container.querySelector("[data-rank-record]")).toHaveAttribute(
      "data-rank-state",
      expected,
    );
    expect(view.getByText(new RegExp(expected, "iu"))).toBeInTheDocument();
  });

  it("shows a partially filled current mark from the inclusive range", () => {
    const view = render(RankRecordHarness, {
      currentLevel: 14,
      name: "Stone",
      rank: { levels: { end: 19, start: 10 } },
    });

    expect(view.getByTestId("rank-fill")).toHaveStyle("clip-path: inset(0 60% 0 0)");
    expect(view.getByText("4 / 10")).toBeInTheDocument();
  });

  it("reveals a spoilered upcoming rank explicitly", async () => {
    const view = render(RankRecordHarness, {
      currentLevel: 0,
      name: "Secret rank",
      rank: { levels: { end: 19, start: 10 } },
      spoilered: true,
    });

    expect(view.getByRole("button", { name: "Reveal spoiler" })).toBeInTheDocument();
    expect(view.queryByRole("listitem", { name: /Secret rank/u })).not.toBeInTheDocument();

    await fireEvent.click(view.getByRole("button", { name: "Reveal spoiler" }));

    expect(view.getByText("Secret rank")).toBeVisible();
  });
});
