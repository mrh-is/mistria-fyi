import type { Page } from "$app/state";
import { SvelteURL } from "svelte/reactivity";

/**
 * Reactive stand-in for SvelteKit's `$app/state` `page` object, for tests that need a URL or status
 * other than the shared setup's, or that drive route changes. Components read `page.url` inside
 * `$derived`, so the stub keeps its fields in `$state` and a test calls `navigate()` to simulate a
 * client-side navigation.
 *
 * The app & client test setup mocks `$app/state` with this module (it exports `page`); a test sets
 * `pageStub.status` or calls `pageStub.navigate()`. Shared client teardown resets both stubs.
 */
const ORIGIN = "https://mistria.fyi";

class PageStub implements Page {
  data = $state({ locale: "en" } as Page["data"]);
  error = null;
  form = undefined;
  params = {};
  route = { id: null };
  shallow = null;
  state = $state<Page["state"]>({});
  status = $state(200);
  url = new SvelteURL(`${ORIGIN}/en`);

  navigate(pathname: string): void {
    this.url.href = `${ORIGIN}${pathname}`;
  }

  reset(): void {
    updated.current = false;
    this.data = { locale: "en" } as Page["data"];
    this.state = {};
    this.status = 200;
    this.url.href = `${ORIGIN}/en`;
  }
}

const pageStub = new PageStub();

/** `$app/state`'s export name, so this module can stand in for it whole. */
const page = pageStub;

/** Reactive deploy detection, matching SvelteKit’s public state contract. */
const updated = $state({
  check: (): Promise<boolean> => Promise.resolve(updated.current),
  current: false,
});

export { page, PageStub, pageStub, updated };
