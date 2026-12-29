import { fireEvent, render } from "@testing-library/svelte";
import type { prefersReducedMotion } from "svelte/motion";
import { afterEach, describe, expect, it, vi } from "vitest";

import VillagerAlphabetIndexHarness from "#lib/components/villager-alphabet-index.test-harness.svelte";

const reducedMotion = vi.hoisted(() => ({ current: false }));
vi.mock(import("svelte/motion"), () => ({
  prefersReducedMotion: reducedMotion as unknown as typeof prefersReducedMotion,
}));

const entries = [
  { id: "villager-balor", name: "Balor" },
  { id: "villager-adeline", name: "Adeline" },
  { id: "villager-aria", name: "Aria" },
  { id: "villager-zara", name: "Zara" },
];

const renderIndexWithPointerHitTesting = () => {
  const scrollIntoView = vi.fn<() => void>();
  Element.prototype.scrollIntoView = scrollIntoView;
  const view = render(VillagerAlphabetIndexHarness, { entries });
  const index = view.getByRole("navigation", { name: "Villager alphabet" });
  const letterA = view.getByRole("button", { name: "Jump to A, first villager record" });
  const letterZ = view.getByRole("button", { name: "Jump to Z, first villager record" });
  const elementFromPoint = vi.fn<() => HTMLElement>(() => letterZ);
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: elementFromPoint,
  });
  return { elementFromPoint, index, letterA, letterZ, scrollIntoView, view };
};

const expectScrubbingStartsOnPointerDown = async ({
  scrollIntoView,
  view,
  index,
  letterA,
}: Pick<
  ReturnType<typeof renderIndexWithPointerHitTesting>,
  "index" | "letterA" | "scrollIntoView" | "view"
>) => {
  await fireEvent.pointerMove(index, { clientX: 10, clientY: 10, pointerId: 1 });

  expect(scrollIntoView).not.toHaveBeenCalled();

  await fireEvent.pointerDown(letterA, { pointerId: 1 });

  expect(document.activeElement).toBe(view.container.querySelector("#villager-adeline"));
  expect(letterA).toHaveAttribute("data-scrub-target", "true");
};

const expectScrubbingMovesToZ = async ({
  view,
  index,
  letterA,
  letterZ,
}: Pick<
  ReturnType<typeof renderIndexWithPointerHitTesting>,
  "index" | "letterA" | "letterZ" | "view"
>) => {
  await fireEvent.pointerMove(index, { clientX: 10, clientY: 10, pointerId: 1 });

  expect(document.activeElement).toBe(view.container.querySelector("#villager-zara"));
  expect(letterA).toHaveAttribute("data-scrub-target", "false");
  expect(letterZ).toHaveAttribute("data-scrub-target", "true");
};

describe("<VillagerAlphabetIndex>", () => {
  afterEach(() => {
    reducedMotion.current = false;
    vi.restoreAllMocks();
  });

  it("renders represented initials in order and activates the first matching record", async () => {
    const scrollIntoView = vi.fn<() => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
    const view = render(VillagerAlphabetIndexHarness, { entries });

    expect(view.getAllByRole("button").map((button) => button.textContent)).toStrictEqual([
      "A",
      "B",
      "Z",
    ]);

    const letterA = view.getByRole("button", { name: "Jump to A, first villager record" });
    await fireEvent.click(letterA);

    expect(document.activeElement).toBe(view.container.querySelector("#villager-adeline"));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
  });

  it("merges initials the locale collates as one letter and orders them by collation", () => {
    const view = render(VillagerAlphabetIndexHarness, {
      entries: [
        { id: "villager-elsie", name: "Elsie" },
        { id: "villager-eloise", name: "éloïse" },
        { id: "villager-zoe", name: "Zoé" },
        { id: "villager-dell", name: "Dell" },
      ],
      locale: "fr",
    });

    expect(view.getAllByRole("button").map((button) => button.textContent)).toStrictEqual([
      "D",
      "E",
      "Z",
    ]);
  });

  it("uses immediate scrolling under reduced motion", async () => {
    const scrollIntoView = vi.fn<() => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
    reducedMotion.current = true;
    const view = render(VillagerAlphabetIndexHarness, { entries });

    await fireEvent.click(view.getByRole("button", { name: "Jump to B, first villager record" }));

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "center" });
  });

  it("scrubs only after a pointer starts on the index", async () => {
    const { elementFromPoint, index, letterA, letterZ, scrollIntoView, view } =
      renderIndexWithPointerHitTesting();
    await expectScrubbingStartsOnPointerDown({ index, letterA, scrollIntoView, view });
    await expectScrubbingMovesToZ({ index, letterA, letterZ, view });

    await fireEvent.pointerUp(index, { pointerId: 1 });
    await fireEvent.click(letterA, { detail: 1 });

    expect(document.activeElement).toBe(view.container.querySelector("#villager-zara"));
    expect(letterZ).toHaveAttribute("data-scrub-target", "false");

    elementFromPoint.mockReturnValue(letterA);
    await fireEvent.pointerMove(index, { clientX: 10, clientY: 10, pointerId: 1 });

    expect(document.activeElement).toBe(view.container.querySelector("#villager-zara"));
  });
});
