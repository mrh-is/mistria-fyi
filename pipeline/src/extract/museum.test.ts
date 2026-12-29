import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeFiddle as makeFiddleBase, stubLocalizer } from "../test-helpers.js";
import { extractMuseum } from "./museum.js";

const localizer = stubLocalizer();

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({ museum_wings: {}, ui: {}, ...overrides });

describe("extractMuseum: wing & set records", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("returns empty record when museum_wings is absent", () => {
    const fiddle = makeFiddleBase({ ui: {} });

    expect(extractMuseum(fiddle, localizer).museum).toStrictEqual({});
  });

  it("extracts wings and sets as records", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          name: "Archaeology",
          sets: {
            aldarian: {
              items: ["sword", "shield"],
              name: "Aldarian",
            },
          },
        },
      },
    });

    const { localeNames, museum } = extractMuseum(fiddle, localizer);

    expect(museum).toStrictEqual({
      archaeology: {
        sets: {
          aldarian: {
            items: ["sword", "shield"],
          },
        },
      },
    });
    expect(localeNames.ja.archaeology).toBe("Archaeology");
    expect(localeNames.ja["archaeology/sets/aldarian"]).toBe("Aldarian");
  });

  it("rejects a wing without a source name", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        gems: {
          sets: {
            rubies: { items: ["ruby"], name: "Rubies" },
          },
        },
      },
    });

    expect(() => extractMuseum(fiddle, localizer)).toThrow(
      "Expected nonempty string for museum_wings.gems.name in museum_wings.toml",
    );
  });

  it("rejects a set without a source name", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          name: "Archaeology",
          sets: {
            fossils: { items: ["bone"] },
          },
        },
      },
    });

    expect(() => extractMuseum(fiddle, localizer)).toThrow(
      "Expected nonempty string for museum_wings.archaeology.sets.fossils.name in museum_wings.toml",
    );
  });
});

describe("extractMuseum: menu order", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("respects wing ordering from UI menus", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        alpha: {
          name: "Alpha",
          sets: { s1: { items: ["a"], name: "S1" } },
        },
        beta: {
          name: "Beta",
          sets: { s2: { items: ["b"], name: "S2" } },
        },
        gamma: {
          name: "Gamma",
          sets: { s3: { items: ["c"], name: "S3" } },
        },
      },
      ui: {
        menus: {
          standard_menus: {
            museum: {
              beta_order: ["s2"],
              gamma_order: ["s3"],
              wings: [{ wing: "gamma" }, { wing: "beta" }],
            },
          },
        },
      },
    });

    expect(Object.keys(extractMuseum(fiddle, localizer).museum)).toStrictEqual(["gamma", "beta"]);
  });

  it("skips wings referenced in UI order but missing from data", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        alpha: {
          name: "Alpha",
          sets: { s1: { items: ["a"], name: "S1" } },
        },
      },
      ui: {
        menus: {
          standard_menus: {
            museum: {
              alpha_order: ["s1"],
              missing_order: [],
              wings: [{ wing: "missing" }, { wing: "alpha" }],
            },
          },
        },
      },
    });

    expect(Object.keys(extractMuseum(fiddle, localizer).museum)).toStrictEqual(["alpha"]);
  });

  it("respects set ordering from UI menus", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          name: "Archaeology",
          sets: {
            aldarian: { items: ["a"], name: "Aldarian" },
            fossils: { items: ["b"], name: "Fossils" },
            relics: { items: ["c"], name: "Relics" },
          },
        },
      },
      ui: {
        menus: {
          standard_menus: {
            museum: {
              archaeology_order: ["relics", "aldarian", "fossils"],
              wings: [{ wing: "archaeology" }],
            },
          },
        },
      },
    });

    const { museum: result } = extractMuseum(fiddle, localizer);
    const sets = result[Object.keys(result)[0] as keyof typeof result];

    expect(Object.keys((sets as { sets: Record<string, unknown> }).sets)).toStrictEqual([
      "relics",
      "aldarian",
      "fossils",
    ]);
  });
});

describe("extractMuseum: wing membership", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("skips wings with no sets", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        empty_wing: {
          name: "Empty",
        },
      },
    });

    expect(extractMuseum(fiddle, localizer).museum).toStrictEqual({});
  });

  it("handles multiple wings with multiple sets", () => {
    const fiddle = makeFiddle({
      museum_wings: {
        archaeology: {
          name: "Archaeology",
          sets: {
            aldarian: { items: ["sword"], name: "Aldarian" },
            fossils: { items: ["bone", "shell"], name: "Fossils" },
          },
        },
        natural: {
          name: "Natural History",
          sets: {
            fish: { items: ["trout"], name: "Fish" },
          },
        },
      },
    });

    expect(extractMuseum(fiddle, localizer).museum).toStrictEqual({
      archaeology: {
        sets: {
          aldarian: { items: ["sword"] },
          fossils: { items: ["bone", "shell"] },
        },
      },
      natural: {
        sets: {
          fish: { items: ["trout"] },
        },
      },
    });
  });
});
