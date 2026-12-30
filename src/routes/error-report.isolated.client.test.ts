import type { AfterNavigate, afterNavigate } from "$app/navigation";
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
  afterNavigate: vi.fn<typeof afterNavigate>(),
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

const leaveExtrasOn = () => {};

const toggleReportExtras = async () => {
  await fireEvent.click(screen.getByRole("checkbox", { name: "Attach progress" }));
  await fireEvent.click(screen.getByRole("checkbox", { name: "Email me back" }));
};

const serverFailure = () =>
  vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ message: "Please try again later." }, { status: 503 }));

const networkFailure = () =>
  vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));

const openUnsubmittedReport = async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  renderError();
  const message = await openReport();
  return { fetchMock, message };
};

const editAndDismissReport = async (message: HTMLElement) => {
  await fireEvent.input(message, { target: { value: "I was checking my museum progress." } });
  await fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
};

const openReportWithExtrasOff = async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  renderError();
  const message = await openReport();

  expect(screen.getByRole("checkbox", { name: "Attach progress" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Email me back" })).not.toBeChecked();
  expect(screen.queryByRole("checkbox", { name: "Attach sync log" })).toBeNull();

  return { fetchMock, message };
};

const submitReviewedReport = async (
  fetchMock: Awaited<ReturnType<typeof openReportWithExtrasOff>>["fetchMock"],
  message: HTMLElement,
) => {
  await fireEvent.input(message, { target: { value: "My reviewed report" } });
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { options, url };
};

const openReportAndOptIntoExtras = async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(userState, "exportBackup").mockReturnValue(JSON.stringify({ progress: { renown: 7 } }));
  renderError();
  await openReport();
  await toggleReportExtras();
  await fireEvent.input(screen.getByRole("textbox", { name: "Your email" }), {
    target: { value: "reporter@example.com" },
  });
  return fetchMock;
};

const setUpReport = () => {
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

describe("error report drafts", () => {
  beforeEach(setUpReport);

  it("offers reports for errors, without offering one for missing pages", () => {
    pageStub.status = 404;
    renderError();

    expect(screen.queryByRole("button", { name: "Report this error" })).toBeNull();
  });

  it("opens an editable draft without submitting, and cancels without sending", async () => {
    const { fetchMock, message } = await openUnsubmittedReport();

    expect(message).toHaveValue("Something went wrong on our end, but your progress is safe.");
    expect(screen.getByText(/public GitHub issue/u)).toBeInTheDocument();
    expect(screen.getByTestId("overlay-state")).toHaveTextContent("active");

    await editAndDismissReport(message);

    expect(fetchMock).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Report this error" })).toHaveFocus();
    });
  });

  it("submits only reviewed text and existing versions by default", async () => {
    const { fetchMock, message } = await openReportWithExtrasOff();
    const { options, url } = await submitReviewedReport(fetchMock, message);

    expect(url).toBe("/api/feedback");
    expect(JSON.parse(options.body as string)).toStrictEqual({
      appVersion: "test-app-version",
      gameDataVersion: trackerData.version,
      message: "My reviewed report",
      turnstileToken: "test-token",
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});

describe("error report navigation", () => {
  beforeEach(setUpReport);

  it("returns to ordinary feedback after navigation, without reopening the report", async () => {
    renderError();
    await openReport();
    pageStub.navigate("/en/museum");
    const [[afterNavigate]] = navigation.afterNavigate.mock.calls;
    afterNavigate({ shallow: false } as AfterNavigate);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("");
  });
});

describe("error report extras & failures", () => {
  beforeEach(setUpReport);

  it.each([
    {
      apply: leaveExtrasOn,
      choice: "left on",
      email: "reporter@example.com",
      saveData: { renown: 7 },
    },
    {
      apply: toggleReportExtras,
      choice: "turned off again",
      email: undefined,
      saveData: undefined,
    },
  ])(
    "sends progress & contact according to the opt-in choice ($choice)",
    async ({ apply, saveData, email }) => {
      const fetchMock = await openReportAndOptIntoExtras();
      await apply();
      await fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
      const payload = JSON.parse(
        (fetchMock.mock.calls[0][1] as RequestInit).body as string,
      ) as Record<string, unknown>;

      expect(payload.saveData).toStrictEqual(saveData);
      expect(payload.email).toBe(email);
    },
  );

  it.each([
    { failure: "server", makeFetch: serverFailure },
    { failure: "network", makeFetch: networkFailure },
  ])("keeps the edited report after a $failure failure", async ({ makeFetch }) => {
    const fetchMock = makeFetch();
    vi.stubGlobal("fetch", fetchMock);
    renderError();
    const message = await openReport();
    await fireEvent.input(message, { target: { value: "Keep this report" } });
    await fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("button", { name: "Copy" });

    expect(message).toHaveValue("Keep this report");
    expect(screen.getByRole("dialog", { name: "Send feedback" })).toBeInTheDocument();
  });
});
