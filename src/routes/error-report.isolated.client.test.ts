import type { AfterNavigate, afterNavigate as onAfterNavigate, onNavigate } from "$app/navigation";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ToolbarFooterHarness from "#lib/components/toolbar-footer.test-harness.svelte";
import { trackerData } from "#lib/data/index.js";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";

import ErrorPage from "./+error.svelte";

const navigation = vi.hoisted(() => ({
  afterNavigate: vi.fn<typeof onAfterNavigate>(),
  onNavigate: vi.fn<typeof onNavigate>(),
}));
vi.mock(import("$app/navigation"), () => navigation);
vi.mock(import("$app/env"), () => ({ dev: true, version: "test-app-version" }));

const renderError = () => {
  const feedbackContext = new FeedbackContext();
  render(ToolbarFooterHarness, { feedbackContext });
  renderWithFeedback(ErrorPage, {}, feedbackContext);
};

const openReport = async () => {
  const button = screen.getByRole("button", { name: "Report this error" });
  button.focus();
  await fireEvent.click(button);
  return screen.findByRole("textbox", { name: "Message" });
};

const stubFetch = () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const messageField = () => screen.getByRole("textbox", { name: "Message" });

/** The body of the one report sent, once it's sent. */
const sentReport = async (fetchMock: ReturnType<typeof stubFetch>) => {
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  const [[url, options]] = fetchMock.mock.calls;
  return { report: JSON.parse(options?.body as string) as Record<string, unknown>, url };
};

const expectNoDialog = async () => {
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
};

const toggleOptIns = async () => {
  await fireEvent.click(screen.getByRole("checkbox", { name: "Attach progress" }));
  await fireEvent.click(screen.getByRole("checkbox", { name: "Email me back" }));
};

const openWithOptIns = async () => {
  vi.spyOn(userState, "exportBackup").mockReturnValue(JSON.stringify({ progress: { renown: 7 } }));
  renderError();
  await openReport();
  await toggleOptIns();
  await fireEvent.input(screen.getByRole("textbox", { name: "Your email" }), {
    target: { value: "reporter@example.com" },
  });
};

const setUp = () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  pageStub.reset();
  pageStub.status = 500;
  pageStub.navigate("/en/private-path?private-query=secret");
  navigation.afterNavigate.mockClear();
  vi.stubGlobal("turnstile", {
    remove: vi.fn<() => void>(),
    render: (_container: HTMLElement, options: { callback: (token: string) => void }) => {
      options.callback("test-token");
      return "test-widget";
    },
    reset: vi.fn<() => void>(),
  });
};

describe("error report", () => {
  beforeEach(setUp);

  it("offers reports for errors, without offering one for missing pages", () => {
    pageStub.status = 404;
    renderError();

    expect(screen.queryByRole("button", { name: "Report this error" })).toBeNull();
  });

  it("opens an editable draft over an inert page", async () => {
    renderError();
    const message = await openReport();

    expect(message).toHaveValue("Something went wrong on our end, but your progress is safe.");
    expect(screen.getByText(/public GitHub issue/u)).toBeInTheDocument();
    // The shell makes its page inert behind the open report.
    expect(screen.getByTestId("page-content").closest("[inert]")).not.toBeNull();
  });

  it("cancels an edited draft without sending it", async () => {
    const fetchMock = stubFetch();
    renderError();
    const message = await openReport();
    await fireEvent.input(message, { target: { value: "I was checking my museum progress." } });
    await fireEvent.keyDown(document, { key: "Escape" });
    await expectNoDialog();

    expect(fetchMock).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Report this error" })).toHaveFocus();
    });
  });

  it("leaves every attachment off by default", async () => {
    renderError();
    await openReport();

    expect(screen.getByRole("checkbox", { name: "Attach progress" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Email me back" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Attach sync log" })).toBeNull();
  });

  it("submits only reviewed text and existing versions by default", async () => {
    const fetchMock = stubFetch();
    renderError();
    await fireEvent.input(await openReport(), { target: { value: "My reviewed report" } });
    const { report, url } = await sentReport(fetchMock);

    expect(url).toBe("/api/feedback");
    expect(report).toStrictEqual({
      appVersion: "test-app-version",
      gameDataVersion: trackerData.version,
      message: "My reviewed report",
      turnstileToken: "test-token",
    });

    await expectNoDialog();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("returns to ordinary feedback after navigation, without reopening the report", async () => {
    renderError();
    await openReport();
    pageStub.navigate("/en/museum");
    // The layout's toolbar & thumb tabs both listen, so the navigation reaches every listener.
    for (const [onNavigated] of navigation.afterNavigate.mock.calls) {
      onNavigated({ shallow: false, type: "link" } as AfterNavigate);
    }
    await expectNoDialog();
    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(messageField()).toHaveValue("");
  });

  it("sends progress and contact details when they're turned on", async () => {
    const fetchMock = stubFetch();
    await openWithOptIns();
    const { report } = await sentReport(fetchMock);

    expect(report).toMatchObject({ email: "reporter@example.com", saveData: { renown: 7 } });
  });

  it("leaves out progress and contact details that are turned off again", async () => {
    const fetchMock = stubFetch();
    await openWithOptIns();
    await toggleOptIns();
    const { report } = await sentReport(fetchMock);

    expect(report).not.toHaveProperty("saveData");
    expect(report).not.toHaveProperty("email");
  });

  it.each([
    {
      fail: (fetchMock: ReturnType<typeof stubFetch>) =>
        fetchMock.mockResolvedValue(
          Response.json({ message: "Please try again later." }, { status: 503 }),
        ),
      failure: "server",
    },
    {
      fail: (fetchMock: ReturnType<typeof stubFetch>) =>
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch")),
      failure: "network",
    },
  ])("keeps the edited report after a $failure failure", async ({ fail }) => {
    fail(stubFetch());
    renderError();
    const message = await openReport();
    await fireEvent.input(message, { target: { value: "Keep this report" } });
    await fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("button", { name: "Copy" });

    expect(message).toHaveValue("Keep this report");
    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeInTheDocument();
  });
});
