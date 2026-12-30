import { fireEvent, screen, waitFor, within } from "@testing-library/svelte";
import { tick } from "svelte";
import type { toast as sonnerToast } from "svelte-sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import FeedbackPanel from "#lib/components/feedback-panel.svelte";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import { outlineText } from "#lib/feedback/outline.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { syncDiagnostics } from "#lib/sync/diagnostics.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import { holdTurnstileScripts } from "#lib/test-utils/turnstile-script.js";

const escapeFeedback = () =>
  fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });

const toast = vi.hoisted(() =>
  Object.assign(vi.fn<typeof sonnerToast>(), {
    error: vi.fn<typeof sonnerToast.error>(),
    warning: vi.fn<typeof sonnerToast.warning>(),
  }),
);

vi.mock(import("svelte-sonner"), () => ({ toast: toast as unknown as typeof sonnerToast }));

const mockTurnstile = () => {
  let widgetId = 0;
  (globalThis as unknown as Record<string, unknown>).turnstile = {
    remove: vi.fn<() => void>(),
    render: (
      _container: HTMLElement,
      options: { callback: (token: string) => void; sitekey: string },
    ) => {
      options.callback("mock-turnstile-token");
      return String(++widgetId);
    },
    reset: vi.fn<() => void>(),
  };
};

const progressTitle = () => "Your progress";
const syncLogTitle = () => "Your sync log";

/** Opens a preview sheet from its row's Peek slip. */
const openSheet = async (slip: string, title: string): Promise<HTMLElement> => {
  const form = screen.getByRole("dialog", { name: "Send feedback" });
  await fireEvent.click(within(form).getByRole("button", { name: slip }));
  return screen.findByRole("dialog", { name: title });
};

/** The sheet's outline as a reader would copy it, one line each. */
const sheetText = (sheet: HTMLElement): string =>
  [...sheet.querySelectorAll(".preview-sheet__line")].map((line) => line.textContent).join("\n");

const closeSheet = async (sheet: HTMLElement): Promise<void> => {
  await fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  await waitFor(() => {
    expect(sheet).not.toBeInTheDocument();
  });
};

const send = async (message: string): Promise<void> => {
  await fireEvent.input(screen.getByRole("textbox", { name: "Message" }), {
    target: { value: message },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));
};

const requestBody = (fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> => {
  const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
  return JSON.parse(options.body as string) as Record<string, unknown>;
};

const outcomes = (outline: string): string[] =>
  [...outline.matchAll(/outcome: (?<outcome>\S+)/gu)].map((match) => match[1]);

const renderFeedbackWithUnreadableSyncLog = () => {
  syncDiagnostics.status("unreadable");
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  const checkbox = screen.getByRole("checkbox", { name: "Attach sync log" });
  return { checkbox, fetchMock };
};

const previewAndCheckUnreadableSyncLog = async (checkbox: HTMLElement) => {
  expect(checkbox).not.toBeChecked();

  await fireEvent.click(checkbox);
  const sheet = await openSheet("Peek at my sync log", syncLogTitle());
  const preview = sheetText(sheet);

  expect(preview).toContain("protocolVersion: 1");
  expect(preview).toContain("outcome: unreadable");

  return { preview, sheet };
};

const toggleSyncLogFromSheet = async (checkbox: HTMLElement, sheet: HTMLElement) => {
  // The sheet's toggle mirrors the row's, and turning it off leaves the sheet open.
  const sheetToggle = within(sheet).getByRole("checkbox", { name: "Attach sync log" });

  expect(sheetToggle).toBeChecked();

  await fireEvent.click(sheetToggle);

  expect(checkbox).not.toBeChecked();
  expect(sheet).toBeInTheDocument();

  await fireEvent.click(sheetToggle);

  expect(checkbox).toBeChecked();
};

const openSyncLogPreview = async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  await fireEvent.click(screen.getByRole("checkbox", { name: "Attach sync log" }));
  const sheet = await openSheet("Peek at my sync log", syncLogTitle());
  return { fetchMock, sheet };
};

const setUpFeedback = () => {
  toast.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mockTurnstile();
};

const submitFeedbackAndWait = async (
  message: string,
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>,
) => {
  await send(message);
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
};

describe("<FeedbackPanel> sync log preview", () => {
  beforeEach(setUpFeedback);

  it("only attaches the previewed sync log when opted in & can undo the choice", async () => {
    const { checkbox, fetchMock } = renderFeedbackWithUnreadableSyncLog();
    const { preview, sheet } = await previewAndCheckUnreadableSyncLog(checkbox);
    await toggleSyncLogFromSheet(checkbox, sheet);
    await closeSheet(sheet);
    await submitFeedbackAndWait("Sync trouble", fetchMock);
    const body = requestBody(fetchMock);

    expect(outlineText(body.syncLog)).toBe(preview);
    expect(checkbox).not.toBeChecked();
  });

  it("shows & sends sync events that arrive after opting in", async () => {
    const { fetchMock, sheet } = await openSyncLogPreview();
    const before = outcomes(sheetText(sheet));
    syncDiagnostics.status("write-failed");
    await tick();
    const preview = sheetText(sheet);

    expect(outcomes(preview)).toHaveLength(before.length + 1);
    expect(outcomes(preview).at(-1)).toBe("write-failed");

    await closeSheet(sheet);
    await submitFeedbackAndWait("Sync trouble", fetchMock);

    expect(outlineText(requestBody(fetchMock).syncLog)).toBe(preview);
  });
});

const previewLargeFarm = async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  const provenance = Array.from({ length: 4000 }, (_value, index) => [
    `almanac/${String(index)}`,
    { playtime: 42, source: "save" },
  ]);
  vi.spyOn(userState, "exportBackup").mockReturnValue(
    JSON.stringify({
      progress: {
        almanac: Array.from(
          { length: 5000 },
          (_value, index) => `long_game_item_identifier_${String(index)}`,
        ),
        provenance: Object.fromEntries(provenance) as unknown,
      },
    }),
  );
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  await fireEvent.click(screen.getByRole("checkbox", { name: "Attach progress" }));
  const sheet = await openSheet("Peek at my progress", progressTitle());
  return { fetchMock, sheet };
};

const previewRedactedProgress = async () => {
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  const sheet = await openSheet("Peek at my progress", progressTitle());
  const preview = sheetText(sheet);

  expect(preview).toContain("lastSavePlaytime: [redacted]");
  expect(preview).toContain("    playtime: [redacted]");
  expect(preview).not.toContain("4321");

  return { preview, sheet };
};

const chooseProgressFromSheet = async (sheet: HTMLElement) => {
  await fireEvent.click(within(sheet).getByRole("checkbox", { name: "Attach progress" }));
  await closeSheet(sheet);

  expect(screen.getByRole("checkbox", { name: "Attach progress" })).toBeChecked();
};

const mockFeedbackWithPlaytimes = () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  const backup = vi.spyOn(userState, "exportBackup").mockReturnValue(
    JSON.stringify({
      progress: {
        lastSavePlaytime: 4321,
        provenance: { renown: { playtime: 4321, source: "save" } },
        renown: 7,
      },
    }),
  );
  return { backup, fetchMock };
};

const expectRedactedAttachment = (fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) => {
  const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
  const body = options.body as string;

  expect(body).not.toContain("4321");

  const { saveData } = JSON.parse(body) as { saveData: unknown };

  const expected = {
    lastSavePlaytime: "[redacted]",
    provenance: { renown: { playtime: "[redacted]", source: "save" } },
    renown: 7,
  };

  expect(saveData).toStrictEqual(expected);

  return saveData;
};

describe("<FeedbackPanel> progress redaction & size", () => {
  beforeEach(setUpFeedback);

  it("redacts playtime values in both the progress preview & attachment", async () => {
    const { backup, fetchMock } = mockFeedbackWithPlaytimes();
    try {
      const { preview, sheet } = await previewRedactedProgress();
      await chooseProgressFromSheet(sheet);
      await submitFeedbackAndWait("A report", fetchMock);
      const body = expectRedactedAttachment(fetchMock);

      expect(outlineText(body)).toBe(preview);
    } finally {
      backup.mockRestore();
    }
  });

  it("shows the same marked summary it submits for a large farm", async () => {
    const { fetchMock, sheet } = await previewLargeFarm();
    const preview = sheetText(sheet);

    expect(preview).toContain(["almanac:", "  count: 5000", "  summarized: true"].join("\n"));

    await closeSheet(sheet);
    await send("A report");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const body = requestBody(fetchMock);

    expect(body.saveData).toHaveProperty("almanac", { count: 5000, summarized: true });
    expect(outlineText(body.saveData)).toBe(preview);
  });
});

const previewImportedFarmProgress = async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ issueUrl: "https://example.com/issues/1" }));
  vi.stubGlobal("fetch", fetchMock);

  userState.loadFromStorage();
  await userState.mergeFromSave(
    { renown: 7 },
    {
      metadata: {
        farmName: "Private Farm Name",
        identity: { creationVersion: null, saveNumber: "123456" },
        importedAt: Date.now(),
        playerName: "Private Player Name",
      },
    },
  );
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  await fireEvent.click(screen.getByRole("checkbox", { name: "Attach progress" }));
  const sheet = await openSheet("Peek at my progress", progressTitle());
  return { fetchMock, sheet };
};

const submitImportFeedback = async (
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>,
  sheet: HTMLElement,
) => {
  await closeSheet(sheet);
  await send("Import feedback");
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
  const body = options.body as string;
  return body;
};

describe("<FeedbackPanel> offered attachments", () => {
  beforeEach(setUpFeedback);

  it("omits sync diagnostics unless chosen", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

    expect(screen.getByRole("checkbox", { name: "Attach sync log" })).toBeVisible();

    await send("A report");
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    expect(requestBody(fetchMock)).not.toHaveProperty("syncLog");
  });

  it("hides the sync log row & its card entry when the log isn't offered", async () => {
    renderWithFeedback(FeedbackPanel, {
      allowSyncLog: false,
      onClose: vi.fn<() => void>(),
      open: true,
    });

    expect(screen.queryByRole("checkbox", { name: "Attach sync log" })).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "What the extras send" }));
    const card = await screen.findByRole("dialog", { name: "What the extras send" });

    expect(within(card).queryByText("Sync log")).toBeNull();
    expect(within(card).getByText("Progress")).toBeVisible();
  });

  it("previews and attaches progress without player or farm names", async () => {
    const { fetchMock, sheet } = await previewImportedFarmProgress();
    const preview = sheetText(sheet);

    expect(preview).toContain("renown: 7");
    expect(preview).not.toContain("Private");

    const body = await submitImportFeedback(fetchMock, sheet);

    expect(JSON.parse(body)).toHaveProperty("saveData.renown", 7);
    expect(body).not.toContain("Private");
    expect(body).not.toContain("lastImport");

    userState.resetAll();
  });
});

const renderFeedbackWithExtras = () => {
  syncDiagnostics.status("unreadable");
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(userState, "exportBackup").mockReturnValue(JSON.stringify({ progress: { renown: 7 } }));
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  const progress = screen.getByRole("checkbox", { name: "Attach progress" });
  const syncLog = screen.getByRole("checkbox", { name: "Attach sync log" });
  const reply = screen.getByRole("checkbox", { name: "Email me back" });
  return { fetchMock, progress, reply, syncLog };
};

const previewAndReverseProgressOptIn = async (progress: HTMLElement) => {
  // From a row: the preview is readable while the extra stays off.
  const sheet = await openSheet("Peek at my progress", progressTitle());

  expect(sheetText(sheet)).toBe("renown: 7");
  expect(within(sheet).getByText("Public")).toBeVisible();

  // From the sheet: switching it on & back off there leaves it off.
  const sheetToggle = within(sheet).getByRole("checkbox", {
    name: "Attach progress",
  });
  await fireEvent.click(sheetToggle);

  expect(progress).toBeChecked();

  await fireEvent.click(sheetToggle);

  expect(progress).not.toBeChecked();

  await closeSheet(sheet);
};

const peekAtSyncLogFromExtrasCard = async () => {
  // From the card: opening it, & peeking from it, turns nothing on.
  await fireEvent.click(screen.getByRole("button", { name: "What the extras send" }));
  const card = await screen.findByRole("dialog", { name: "What the extras send" });
  await fireEvent.click(within(card).getByRole("button", { name: "Peek at my sync log" }));
  const sheet = await screen.findByRole("dialog", { name: syncLogTitle() });

  expect(sheetText(sheet)).toContain("outcome: unreadable");

  await closeSheet(sheet);

  expect(card).toBeInTheDocument();

  await fireEvent.click(within(card).getByRole("button", { name: "Got it" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "What the extras send" })).toBeNull();
  });
};

describe("<FeedbackPanel> form & attachment defaults", () => {
  beforeEach(setUpFeedback);

  it("renders form fields when open", () => {
    renderWithFeedback(FeedbackPanel, {
      accentColor: "var(--color-category-museum)",
      onClose: vi.fn<() => void>(),
      open: true,
    });

    const dialog = screen.getByRole("dialog", { name: "Send feedback" });

    expect(dialog).toHaveAttribute(
      "style",
      "--primary: var(--color-category-museum); --ring: var(--color-category-museum);",
    );
    expect(
      screen.getByRole("checkbox", {
        name: (name) => name.includes("Email me back"),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("What’s up? Bugs, ideas, questions, kind words…"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("renders nothing when closed", () => {
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: false });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends nothing previewed from a row, the card, or the sheet unless it's switched on", async () => {
    const { fetchMock, progress, reply, syncLog } = renderFeedbackWithExtras();
    await previewAndReverseProgressOptIn(progress);
    await peekAtSyncLogFromExtrasCard();
    for (const toggle of [progress, syncLog, reply]) {
      expect(toggle).not.toBeChecked();
    }

    await submitFeedbackAndWait("Just looking", fetchMock);
    const body = requestBody(fetchMock);

    expect(body).not.toHaveProperty("saveData");
    expect(body).not.toHaveProperty("syncLog");
    expect(body).not.toHaveProperty("email");
  });
});

const expectReplyExplanationBeforeOptIn = (reply: HTMLElement) => {
  expect(reply).not.toBeChecked();
  expect(screen.queryByRole("textbox", { name: "Your email" })).toBeNull();
  expect(reply).toHaveAccessibleDescription(
    `Private We’ll ask for your email so Michael can write back. Nobody else sees it, and it never goes on the issue.`,
  );
  expect(
    "We’ll ask for your email so Michael can write back. Nobody else sees it, and it never goes on the issue.",
  ).toContain("Michael");
};

const openProgressSheetFromExtrasCard = async () => {
  const info = screen.getByRole("button", { name: "What the extras send" });
  info.focus();
  await fireEvent.click(info);
  const card = await screen.findByRole("dialog", { name: "What the extras send" });
  const slip = within(card).getByRole("button", { name: "Peek at my progress" });
  slip.focus();
  await fireEvent.click(slip);
  await screen.findByRole("dialog", { name: progressTitle() });
  return { card, info, slip };
};

const dismissProgressSheet = async (card: HTMLElement, slip: HTMLElement) => {
  await escapeFeedback();
  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: progressTitle() })).toBeNull();
  });

  expect(card).toBeInTheDocument();

  await waitFor(() => {
    expect(slip).toHaveFocus();
  });
};

const dismissExtrasCard = async () => {
  await escapeFeedback();
  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "What the extras send" })).toBeNull();
  });
};

const expectExtrasOpenerFocused = (info: HTMLElement) =>
  waitFor(() => {
    expect(info).toHaveFocus();
  });

describe("<FeedbackPanel> attachment explanations & validation", () => {
  beforeEach(setUpFeedback);

  it("says who sees each extra before it's switched on", () => {
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

    expect(screen.getByRole("checkbox", { name: "Attach progress" })).toHaveAccessibleDescription(
      `Public What you’ve checked off & your skill levels, so we can see what you’re seeing.`,
    );
    expect(screen.getByRole("checkbox", { name: "Attach sync log" })).toHaveAccessibleDescription(
      `Public Your recent save file syncs from this tab, for when syncing acts up. Names & sync links come out first.`,
    );
  });

  it("says a reply needs a private email, seen only by Michael, before opting in", async () => {
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
    const reply = screen.getByRole("checkbox", { name: "Email me back" });
    expectReplyExplanationBeforeOptIn(reply);

    await fireEvent.click(reply);
    const email = screen.getByRole("textbox", { name: "Your email" });

    expect(email).toHaveAccessibleDescription(
      "Only Michael sees this. It never goes on the issue.",
    );
    expect("Only Michael sees this. It never goes on the issue.").toContain("Michael");
    expect(reply.closest(".extra-row")).toContainElement(email);
  });

  it("closes only the top layer on Escape, and returns focus to its opener", async () => {
    const onClose = vi.fn<() => void>();
    renderWithFeedback(FeedbackPanel, { onClose, open: true });
    const { card, info, slip } = await openProgressSheetFromExtrasCard();
    await dismissProgressSheet(card, slip);
    await dismissExtrasCard();

    expect(onClose).not.toHaveBeenCalled();

    await expectExtrasOpenerFocused(info);
  });

  it("clears email validation when the reply is switched off", async () => {
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
    const reply = screen.getByRole("checkbox", { name: "Email me back" });
    await fireEvent.click(reply);
    await fireEvent.blur(screen.getByRole("textbox", { name: "Your email" }));

    expect(screen.getByRole("textbox", { name: "Your email" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    await fireEvent.click(reply);
    await fireEvent.click(reply);

    expect(screen.getByRole("textbox", { name: "Your email" })).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });
});

const renderFeedbackWithReportableElement = () => {
  const feedbackContext = new FeedbackContext();
  const reportableElement = document.createElement("div");
  document.body.append(reportableElement);
  feedbackContext.reportableAttachment({
    category: "recipe",
    displayName: "Tomato Soup",
    entityId: "tomato_soup",
    page: "/recipes",
  })(reportableElement);

  const view = renderWithFeedback(
    FeedbackPanel,
    {
      onClose: vi.fn<() => void>(),
      open: true,
      pickerEnabled: true,
    },
    feedbackContext,
  );
  return { feedbackContext, reportableElement, view };
};

const selectReportableSoup = async (feedbackContext: FeedbackContext) => {
  await fireEvent.click(screen.getByRole("button", { name: "Point at something" }));

  expect(feedbackContext.isPicking).toBe(true);

  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "Send feedback" })).toBeNull();
  });

  feedbackContext.select({
    category: "recipe",
    displayName: "Tomato Soup",
    entityId: "tomato_soup",
    page: "/recipes",
  });

  await expect(screen.findByText("Tomato Soup")).resolves.toBeInTheDocument();

  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Change" })).toHaveFocus();
  });
};

const chooseReportableAttachment = async () => {
  const feedbackContext = new FeedbackContext();
  const reportableElement = document.createElement("div");
  document.body.append(reportableElement);
  feedbackContext.reportableAttachment({
    category: "recipe",
    displayName: "Tomato Soup",
    entityId: "tomato_soup",
    page: "/recipes",
  })(reportableElement);
  renderWithFeedback(
    FeedbackPanel,
    {
      onClose: vi.fn<() => void>(),
      open: true,
      pickerEnabled: true,
    },
    feedbackContext,
  );

  await fireEvent.click(screen.getByRole("button", { name: "Point at something" }));
  feedbackContext.select({
    category: "recipe",
    displayName: "Tomato Soup",
    entityId: "tomato_soup",
    page: "/recipes",
  });
  return reportableElement;
};

const submitSelectedAttachment = async (fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) => {
  await fireEvent.input(await screen.findByRole("textbox", { name: "Message" }), {
    target: { value: "The ingredients are wrong" },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
  return options;
};

describe("<FeedbackPanel> element picker", () => {
  beforeEach(setUpFeedback);

  it("offers the picker only when enabled and reportable elements exist", async () => {
    const { feedbackContext, reportableElement, view } = renderFeedbackWithReportableElement();
    await selectReportableSoup(feedbackContext);

    await fireEvent.click(screen.getByRole("button", { name: "Clear selected item" }));

    expect(screen.queryByText("Tomato Soup")).toBeNull();

    view.unmount();
    reportableElement.remove();
  });

  it("includes the selected element in the submission payload", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ issueUrl: "https://example.com/issues/1" }));
    vi.stubGlobal("fetch", fetchMock);
    const reportableElement = await chooseReportableAttachment();
    const options = await submitSelectedAttachment(fetchMock);

    expect(JSON.parse(options.body as string)).toMatchObject({
      selectedElement: {
        category: "recipe",
        displayName: "Tomato Soup",
        entityId: "tomato_soup",
        page: "/recipes",
      },
    });

    reportableElement.remove();
  });
});

const submitEmptyFeedback = async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

  const sendButton = screen.getByRole("button", { name: "Send" });

  expect(sendButton).not.toHaveAttribute("aria-disabled");

  await fireEvent.click(sendButton);
  return fetchMock;
};

const expectInvalidMessageFocus = () => {
  const message = screen.getByRole("textbox", { name: "Message" });

  expect(message).toHaveAttribute("aria-invalid", "true");
  expect(message).toHaveAttribute("aria-describedby", "feedback-message-error");
  expect(document.querySelector("#feedback-message-error")).toBe(screen.getByRole("alert"));
  expect(message).toHaveFocus();
};

const openReplyField = async () => {
  renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

  await fireEvent.click(
    screen.getByRole("checkbox", {
      name: (name) => name.includes("Email me back"),
    }),
  );
  const email = screen.getByRole("textbox", { name: "Your email" });
  return email;
};

describe("<FeedbackPanel> message & email validation", () => {
  beforeEach(setUpFeedback);

  it("prevents submission when the message is empty", async () => {
    const fetchMock = await submitEmptyFeedback();

    expect(fetchMock).not.toHaveBeenCalled();

    expectInvalidMessageFocus();

    expect(screen.getByRole("alert")).toHaveTextContent("What did you wanna say?");
  });

  it("exposes email purpose and validation relationship", async () => {
    const email = await openReplyField();

    expect(email).toHaveAttribute("autocomplete", "email");
    expect(email).toHaveAttribute("name", "email");

    const message = screen.getByRole("textbox", { name: "Message" });
    await fireEvent.input(message, { target: { value: "test message" } });

    await fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAttribute("aria-describedby", "feedback-email-error");
    expect(email).toHaveFocus();
  });

  it.each([
    ["me@example.com", false],
    // One emoji is one character to a Unicode pattern, and a domain's last part needs two.
    ["me@example.😀", true],
  ])("checks the length of the last part of %s", async (address, invalid) => {
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
    await fireEvent.click(
      screen.getByRole("checkbox", { name: (name) => name.includes("Email me back") }),
    );
    const email = screen.getByRole("textbox", { name: "Your email" });
    await fireEvent.input(email, { target: { value: address } });
    await fireEvent.blur(email);

    expect(email.getAttribute("aria-invalid") === "true").toBe(invalid);
  });
});

const startValidationShake = async () => {
  const view = renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  await vi.advanceTimersByTimeAsync(0);
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await vi.advanceTimersByTimeAsync(0);

  return view;
};

describe("<FeedbackPanel> keyboard, drafts, & dismissal", () => {
  beforeEach(setUpFeedback);

  it("preserves a dismissed draft", async () => {
    const view = renderWithFeedback(FeedbackPanel, {
      onClose: vi.fn<() => void>(),
      open: true,
    });
    const message = screen.getByRole("textbox", { name: "Message" });
    await fireEvent.input(message, { target: { value: "Draft feedback" } });

    await view.rerender({ onClose: vi.fn<() => void>(), open: false });
    await view.rerender({ onClose: vi.fn<() => void>(), open: true });

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Draft feedback");
  });

  it("closes on Escape even when focus is outside the dialog", async () => {
    const onClose = vi.fn<() => void>();
    renderWithFeedback(FeedbackPanel, { onClose, open: true });

    document.body.focus();
    await fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("contains keyboard focus within the open dialog", async () => {
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Send feedback" })).toHaveFocus();
    });
    const closeButton = screen.getByRole("button", { name: "Close Send feedback" });
    closeButton.focus();

    await fireEvent.keyDown(document, { key: "Tab", shiftKey: true });

    const sendButton = screen.getByRole("button", { name: "Send" });

    expect(document.activeElement).toBe(sendButton);
  });

  it("restores focus to the opener when the dialog closes", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();

    try {
      const view = renderWithFeedback(FeedbackPanel, {
        onClose: vi.fn<() => void>(),
        open: true,
      });
      await waitFor(() => {
        expect(screen.getByRole("dialog", { name: "Send feedback" })).toHaveFocus();
      });

      await view.rerender({ onClose: vi.fn<() => void>(), open: false });

      await waitFor(() => {
        expect(opener).toHaveFocus();
      });
    } finally {
      opener.remove();
    }
  });

  it("cancels the validation shake timer on unmount", async () => {
    vi.useFakeTimers();
    try {
      const view = await startValidationShake();

      expect(vi.getTimerCount()).toBe(1);

      view.unmount();
      await vi.advanceTimersByTimeAsync(0);

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

const submitPreviewFeedback = async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ dryRun: true })));
  const onClose = vi.fn<() => void>();
  renderWithFeedback(FeedbackPanel, { onClose, open: true });

  await fireEvent.input(screen.getByRole("textbox", { name: "Message" }), {
    target: { value: "Something is wrong" },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));

  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
  });
};

describe("<FeedbackPanel> submission state", () => {
  beforeEach(setUpFeedback);

  it("disables submission while the request is in flight", async () => {
    const request = Promise.withResolvers<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn<() => Promise<Response>>(() => request.promise),
    );
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

    await fireEvent.input(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Something is wrong" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();

    request.resolve(Response.json({ issueUrl: "https://example.com/issues/1" }));
    await waitFor(() => {
      expect(toast).toHaveBeenCalledTimes(1);
    });
  });

  it("clears the form and closes after a successful submission", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ issueUrl: "https://example.com/issues/1" })),
    );
    const onClose = vi.fn<() => void>();
    renderWithFeedback(FeedbackPanel, { onClose, open: true });

    await fireEvent.input(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Something is wrong" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("");
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("says a preview build filed nothing, without an issue link", async () => {
    await submitPreviewFeedback();

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("");
    expect(toast).toHaveBeenCalledTimes(1);

    const [notice, options] = toast.mock.calls[0] as [string, { action?: unknown } | undefined];

    expect(notice).toContain("Preview build");
    expect(notice).toContain("nothing was filed");
    expect(options?.action).toBeUndefined();
  });
});

const renderPartialSubmissionForm = async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ emailSaved: false, issueUrl: "https://example.com/issues/1" }),
    );
  vi.stubGlobal("fetch", fetchMock);
  const onClose = vi.fn<() => void>();
  renderWithFeedback(FeedbackPanel, { onClose, open: true });

  await fireEvent.click(
    screen.getByRole("checkbox", {
      name: (name) => name.includes("Email me back"),
    }),
  );
  return { fetchMock, onClose };
};

const submitFeedbackWithContact = async () => {
  await fireEvent.input(screen.getByRole("textbox", { name: "Message" }), {
    target: { value: "Something is wrong" },
  });
  await fireEvent.input(screen.getByRole("textbox", { name: "Your email" }), {
    target: { value: "private@example.com" },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Send" }));

  await waitFor(() => {
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });
};

const reopenFeedbackAndWaitForTurnstile = async (
  held: ReturnType<typeof holdTurnstileScripts>,
  view: ReturnType<typeof renderWithFeedback>,
) => {
  await view.rerender({ onClose: vi.fn<() => void>(), open: false });
  await view.rerender({ onClose: vi.fn<() => void>(), open: true });
  await waitFor(() => {
    expect(held.scripts()).toHaveLength(1);
  });
};

const failInitialTurnstileLoad = async () => {
  vi.stubGlobal("turnstile", undefined);
  const held = holdTurnstileScripts();
  const view = renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });
  await waitFor(() => {
    expect(held.scripts()).toHaveLength(1);
  });
  held.fail();
  return { held, view };
};

describe("<FeedbackPanel> submission fallback", () => {
  beforeEach(setUpFeedback);

  it("treats partial submission as final without exposing or duplicating contact details", async () => {
    const { fetchMock, onClose } = await renderPartialSubmissionForm();
    await submitFeedbackWithContact();
    const [warning] = toast.warning.mock.calls[0] as [string];

    expect(warning).toContain(
      "Your feedback went through, but we couldn’t save your email, so I won’t be able to reply. If you still want a private reply, submit feedback again, and I’ll get it sorted out.",
    );
    expect(warning).not.toContain("comment");
    expect(warning).not.toContain("private@example.com");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the fallback copy action after a failed submission", async () => {
    vi.stubGlobal("fetch", vi.fn<() => Promise<never>>().mockRejectedValue(new Error("offline")));
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

    await fireEvent.input(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Something is wrong" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await expect(screen.findByRole("alert")).resolves.toHaveTextContent(
      "We couldn’t send your feedback. Check that you’re online, then please try again.",
    );
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });

  it("downloads Turnstile again after a failed attempt, without a reload", async () => {
    const { held, view } = await failInitialTurnstileLoad();

    await expect(screen.findByRole("link", { name: /GitHub/u })).resolves.toBeInTheDocument();

    await reopenFeedbackAndWaitForTurnstile(held, view);
    const render = vi.fn<() => string>(() => "1");
    held.load({ remove: vi.fn<() => void>(), render, reset: vi.fn<() => void>() });
    await waitFor(() => {
      expect(render).toHaveBeenCalledTimes(1);
    });

    expect(screen.queryByRole("link", { name: /GitHub/u })).toBeNull();
  });

  it("offers the GitHub fallback as a link when Turnstile fails", async () => {
    (globalThis as unknown as Record<string, unknown>).turnstile = {
      remove: vi.fn<() => void>(),
      render: (_container: HTMLElement, options: { "error-callback": () => void }) => {
        options["error-callback"]();
        return "1";
      },
      reset: vi.fn<() => void>(),
    };
    renderWithFeedback(FeedbackPanel, { onClose: vi.fn<() => void>(), open: true });

    const link = await screen.findByRole("link", { name: /GitHub/u });

    expect(link).toHaveAttribute("href", "https://github.com/mrh-is/mistria-fyi/issues/new");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    // One message places the link, so the sentence keeps each locale's word order & punctuation.
    expect(link.closest("p")?.textContent.replaceAll(/\s+/gu, " ").trim()).toBe(
      "Our bot check isn’t loading right now. You can still submit feedback on GitHub directly.",
    );
  });
});
