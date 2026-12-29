import { describe, expect, expectTypeOf, it } from "vitest";

import type { ProgressState } from "#lib/types/user-progress.js";

import { mutableCopy } from "./mutable.js";
import type { Mutable, Stateful } from "./mutable.js";

interface Shelf {
  readonly ids: ReadonlySet<string>;
  readonly labels: Readonly<Record<string, readonly string[]>>;
  readonly size: number;
}

describe("mutable", () => {
  it("undoes read-only fields & collections, but not a collection's items", () => {
    expectTypeOf<Mutable<Shelf>["ids"]>().toEqualTypeOf<Set<string>>();
    expectTypeOf<Mutable<Shelf>["labels"][string]>().toEqualTypeOf<string[]>();
    expectTypeOf<Mutable<readonly Shelf[]>[number]>().toEqualTypeOf<Shelf>();
  });

  it("leaves a function member alone", () => {
    type Label = (id: string) => string;

    expectTypeOf<Mutable<{ readonly label: Label }>["label"]>().toEqualTypeOf<Label>();
  });

  it("rejects a read-only value whose collections could change", () => {
    expectTypeOf<ProgressState>().not.toExtend<Mutable<ProgressState>>();
    expectTypeOf<Mutable<ProgressState>>().toExtend<ProgressState>();
  });
});

describe("stateful", () => {
  it("makes only the value's own fields settable", () => {
    expectTypeOf<Stateful<{ readonly shelf: Shelf }>>().toEqualTypeOf<{ shelf: Shelf } & object>();
  });
});

describe(mutableCopy, () => {
  it("leaves the original alone when the copy changes", () => {
    const shelf: Shelf = { ids: new Set(["turnip"]), labels: { crop: ["Turnip"] }, size: 1 };
    const copy = mutableCopy(shelf);
    copy.ids.add("potato");
    copy.labels.crop.push("Potato");
    copy.size = 2;

    expect(shelf).toStrictEqual({
      ids: new Set(["turnip"]),
      labels: { crop: ["Turnip"] },
      size: 1,
    });
  });
});
