import { render, within } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";

import ShelfGroups from "#lib/components/shelf-groups.svelte";
import type { Shelf } from "#lib/engine/shelves.js";

interface Row {
  name: string;
  shelf: Shelf;
}

const group = createRawSnippet<[readonly Row[]]>((rows) => ({
  render: () =>
    `<div>${rows()
      .map(({ name }) => name)
      .join(", ")}</div>`,
}));

const renderSearchShelves = () => {
  const view = render(ShelfGroups<Row>, {
    forceOpen: true,
    getKey: (row: Row) => row.name,
    getShelf: (row: Row) => row.shelf,
    group,
    items: [
      { name: "Turnip", shelf: "todo" },
      { name: "Wild Berries", shelf: "notNow" },
      { name: "Spice Berries", shelf: "notNow" },
    ],
  });
  return view;
};

const expectInitialTodoAndNotNowShelves = (view: ReturnType<typeof renderSearchShelves>) => {
  const todo = within(view.getByRole("group", { name: "To do" }));
  const notNow = within(view.getByRole("group", { name: "Not now" }));

  expect(todo.getByRole("heading", { name: "To do" })).toBeVisible();
  expect(todo.getByText("1")).toBeVisible();
  expect(todo.getByText("Turnip")).toBeVisible();
  expect(notNow.getByRole("heading", { name: "Not now" })).toBeVisible();
  expect(notNow.getByText("2")).toBeVisible();
};

const expectNotNowAsOnlyMatch = async (view: ReturnType<typeof renderSearchShelves>) => {
  await view.rerender({ items: [{ name: "Wild Berries", shelf: "notNow" }] });

  expect(view.queryByRole("group", { name: "To do" })).toBeNull();

  const onlyMatch = within(view.getByRole("group", { name: "Not now" }));

  expect(onlyMatch.getByRole("heading", { name: "Not now" })).toBeVisible();
  expect(onlyMatch.getByText("1")).toBeVisible();
  expect(onlyMatch.getByText("Wild Berries")).toBeVisible();

  return onlyMatch;
};

describe("<ShelfGroups> during search", () => {
  it("labels the first shelf when only Not now rows match", async () => {
    const view = renderSearchShelves();
    expectInitialTodoAndNotNowShelves(view);
    const onlyMatch = await expectNotNowAsOnlyMatch(view);

    await view.rerender({ labelFirstShelf: false });

    expect(onlyMatch.queryByRole("heading", { name: "Not now" })).toBeNull();
    expect(onlyMatch.getByText("Wild Berries")).toBeVisible();
  });
});
