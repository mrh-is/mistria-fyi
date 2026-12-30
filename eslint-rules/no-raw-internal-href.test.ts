import { RuleTester } from "eslint";
import svelteParser from "svelte-eslint-parser";
import { describe, expect, it } from "vitest";

import rule from "./no-raw-internal-href.js";

// Vitest names & runs each case, so RuleTester's own blocks only call their callbacks.
const runNow = (_name: string, run: () => void) => {
  run();
};
RuleTester.describe = runNow;
RuleTester.it = runNow;

const tester = new RuleTester({ languageOptions: { parser: svelteParser } });

const error = (route: string) => ({
  data: { route: JSON.stringify(route) },
  messageId: "rawInternalHref",
});

describe("no-raw-internal-href", () => {
  it.each([
    { code: `<a href="/about">About</a>`, errors: [error("/about")] },
    { code: `<a href="about">About</a>`, errors: [error("about")] },
    { code: `<a href="./data">Data</a>`, errors: [error("./data")] },
    { code: `<a href="/villagers/{id}">Villager</a>`, errors: [error("/villagers/")] },
    { code: `<a href={"/privacy"}>Privacy</a>`, errors: [error("/privacy")] },
    // oxlint-disable-next-line no-template-curly-in-string -- Svelte source containing a template literal
    { code: "<a href={`/villagers/${id}`}>Villager</a>", errors: [error("/villagers/")] },
    { code: `<a href={open ? "/data" : localizedHref("")}>Data</a>`, errors: [error("/data")] },
    { code: `<a href={target || "/"}>Home</a>`, errors: [error("/")] },
    { code: `<Button href="/data">Data</Button>`, errors: [error("/data")] },
    { code: `<a href={"/villagers/" + id}>Villager</a>`, errors: [error("/villagers/")] },
    { code: `<a href={"/" + section + "/" + id}>Entry</a>`, errors: [error("/")] },
  ])("rejects $code", (testCase) => {
    expect(() => {
      tester.run("no-raw-internal-href", rule, { invalid: [testCase], valid: [] });
    }).not.toThrow();
  });

  it.each([
    `<a href={localizedHref("about")}>About</a>`,
    `<a href={localizedHref("dev/fonts", { locale })}>Fonts</a>`,
    `<a href={resolve("/about")}>About</a>`,
    `<a href={source}>Source</a>`,
    `<a {href}>Link</a>`,
    `<a href={disabled ? undefined : href}>Link</a>`,
    // oxlint-disable-next-line no-template-curly-in-string -- Svelte source containing a template literal
    "<a href={`${base}/about`}>About</a>",
    `<a href="https://www.fieldsofmistria.com/">Fields of Mistria</a>`,
    `<a href="mailto:michael@mistria.fyi">Email</a>`,
    `<a href="//example.com/">Example</a>`,
    `<a href="#main-content">Skip</a>`,
    `<a href="?tab=backup">Backup</a>`,
    `<a href={base + "/about"}>About</a>`,
    `<svg><use href="/sprites.svg#turnip" /></svg>`,
    `<svg><image href="/static/turnip.png" /></svg>`,
    `<link rel="stylesheet" href="/fonts.css" />`,
    `<a title="/about">Not an href</a>`,
  ])("accepts %s", (code) => {
    expect(() => {
      tester.run("no-raw-internal-href", rule, { invalid: [], valid: [code] });
    }).not.toThrow();
  });
});
