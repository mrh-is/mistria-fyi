import { describe, expectTypeOf, it } from "vitest";

import type { ItemId } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

import type { UserState } from "./progress-default-state.js";
import { userState } from "./user-state.svelte.js";

describe("the readonly user state", () => {
  it("exposes readonly nested state while preserving branded IDs", () => {
    expectTypeOf(userState.state.progress.almanac).toEqualTypeOf<ReadonlySet<ItemId>>();
    expectTypeOf(userState.state.progress.almanac).not.toHaveProperty("add");
    expectTypeOf(userState.state.progress.almanac).not.toHaveProperty("clear");
    expectTypeOf(userState.state.progress.almanac).not.toHaveProperty("delete");
    expectTypeOf<DeepReadonly<ItemId>>().toEqualTypeOf<ItemId>();
  });

  it("exposes the clock as read-only, so only the store's own setters change it", () => {
    expectTypeOf(userState.state).toEqualTypeOf<DeepReadonly<UserState>>();
    expectTypeOf(userState.state.worldState).toEqualTypeOf<DeepReadonly<UserState["worldState"]>>();
  });
});
