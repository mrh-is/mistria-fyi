import { describe, expect, it } from "vitest";
import toRuntime from "wuchale/runtime";

import { trackerData } from "#lib/data/index.js";
import { pageMetadata } from "#lib/data/page-metadata.js";
import { loadAboutCatalog } from "#lib/i18n/about-ui.js";
import { renderToFragment } from "#lib/test-utils/render-to-fragment.js";

import AboutPage from "./+page.svelte";
import { aboutMetadata } from "./about-metadata.js";

const loadTraditionalChineseAbout = async () => {
  const aboutCatalog = await loadAboutCatalog("zh-Hant");

  const metadata = pageMetadata(aboutMetadata(toRuntime(aboutCatalog, "zh-Hant")));
  return { aboutCatalog, metadata };
};

const renderEnglishAboutPage = async () => {
  const aboutCatalog = await loadAboutCatalog("en");

  const { container, queries, text } = renderToFragment(AboutPage, {
    props: {
      data: {
        aboutCatalog,
        locale: "en",
        metadata: pageMetadata({ description: "About the Field Guide", title: "About" }),
      },
    },
  });
  return { container, queries, text };
};

describe("about and legal page", () => {
  it("uses translated metadata for Traditional Chinese", async () => {
    const { metadata } = await loadTraditionalChineseAbout();

    expect(metadata.title).toBe("關於");

    expect(metadata.description).toBe(
      "了解為《Fields of Mistria》打造的非官方 Mistria Field Guide。",
    );
  });

  it("keeps links & icons attached to their translated sentences", async () => {
    const { aboutCatalog, metadata } = await loadTraditionalChineseAbout();

    const { queries } = renderToFragment(AboutPage, {
      props: {
        data: {
          aboutCatalog,
          locale: "zh-Hant",
          metadata,
        },
      },
    });

    const studio = queries.getByRole("link", { name: "NPC Studio" });

    expect(studio.getAttribute("href")).toBe("https://www.npcstudio.com/");

    expect(studio.closest("p")?.textContent).toContain("與 NPC Studio 沒有任何隸屬");

    const contact = queries.getByRole("link", { name: "私下聯絡我" });

    expect(contact.getAttribute("href")).toBe("mailto:michael@mistria.fyi");

    expect(contact.closest("p")?.querySelector(".feedback-icon")).not.toBeNull();
  });

  it("states the project’s identity, purpose, & maintainer", async () => {
    const { text } = await renderEnglishAboutPage();

    expect(text).toContain("independent, unofficial, & noncommercial fan project");

    expect(text).toMatch(/progress in\s+Fields of Mistria\./u);

    expect(text).toMatch(/maintained by\s+Michael Helmbrecht\./u);
  });

  it("explains its relationship to NPC Studio", async () => {
    const { queries, text } = await renderEnglishAboutPage();

    expect(text).toContain("affiliated with, endorsed by, supported by, or sponsored by");

    expect(text).toMatch(/sponsored by\s+NPC Studio\s+\(though, call me!\)\./u);

    expect(queries.getByRole("link", { name: "NPC Studio" }).getAttribute("href")).toBe(
      "https://www.npcstudio.com/",
    );

    expect(text).toContain("all the content therein");
  });

  it("reports the game data version & possible lag", async () => {
    const { text } = await renderEnglishAboutPage();

    expect(text).toContain(`game version ${trackerData.version}`);

    expect(text).toContain("briefly be out of date");
  });

  it("links to contact, privacy, the AI disclosure, & home", async () => {
    const { container, queries } = await renderEnglishAboutPage();

    expect(container.querySelector("a[href='mailto:michael@mistria.fyi']")).not.toBeNull();

    expect(container.querySelector(".feedback-icon")).not.toBeNull();

    expect(queries.getByRole("link", { name: "Privacy" })).not.toBeNull();

    expect(queries.getByRole("button", { name: "AI disclosure" })).not.toBeNull();

    expect(queries.getByRole("link", { name: "Back to home" }).getAttribute("href")).toBe("/en");
  });
});
