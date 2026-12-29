import { beforeEach, describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";
import { renderToFragmentWithFeedback } from "#lib/test-utils/render-to-fragment-with-feedback.js";

import DataPage from "./+page.svelte";

const disclosureState = (container: HTMLElement, title: string): null | string | undefined => {
  const triggers = container.querySelectorAll("[data-slot='collapsible-trigger']");
  return [...triggers]
    .find((trigger) => trigger.textContent.includes(title))
    ?.getAttribute("aria-expanded");
};

const renderDataTools = () => {
  const { container, text } = renderToFragmentWithFeedback(DataPage, { props: {} });
  return { container, text };
};

describe("data management page", () => {
  beforeEach(() => {
    pageStub.reset();
    pageStub.navigate("/en/data");
  });

  it("collects transfer, backup, & reset tools in the field kit", () => {
    const { container, text } = renderDataTools();

    expect(text).toContain("Data management");

    expect(text).toContain("Field kit");

    for (const title of [
      "Import from save file",
      "Transfer to another device",
      "Backup & restore",
      "Danger zone",
    ]) {
      expect(disclosureState(container, title)).toBeDefined();
    }

    expect(text).toContain(`Fields of Mistria v${trackerData.version}`);
  });

  it("leaves site-wide links & actions outside the Data page", () => {
    const { container, text } = renderDataTools();

    expect(container.querySelector("a[href='/about']")).toBeNull();

    expect(container.querySelector("a[href='/privacy']")).toBeNull();

    expect(text).not.toContain("Send feedback");

    expect(text).not.toContain("AI disclosure");
  });

  // The page is prerendered, so the server never sees `?section=`; the browser opens the tool.
  it("renders deep-linked tools closed on the server", () => {
    pageStub.navigate("/en/data?section=transfer");

    const { container } = renderToFragmentWithFeedback(DataPage, { props: {} });

    expect(disclosureState(container, "Import from save file")).toBe("false");
    expect(disclosureState(container, "Transfer to another device")).toBe("false");
  });
});
