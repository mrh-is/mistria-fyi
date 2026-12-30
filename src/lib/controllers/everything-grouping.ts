import { building } from "$app/env";
import { goto } from "$app/navigation";
import { page } from "$app/state";

import { userState } from "#lib/stores/user-state.svelte.js";

type EverythingGrouping = "category" | "source";

const readEverythingGrouping = (): EverythingGrouping => {
  const requested = building ? undefined : page.url.searchParams.get("group");
  if (requested === "source" || requested === "category") {
    return requested;
  }
  return userState.state.everythingGrouping;
};

const selectEverythingGrouping = (group: EverythingGrouping): void => {
  userState.setEverythingGrouping(group);
  const url = new URL(page.url.href);
  url.searchParams.set("group", group);
  url.hash = "";
  void goto(url, { reset: false });
};

export { readEverythingGrouping, selectEverythingGrouping };
export type { EverythingGrouping };
