import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";

import DialogForm from "./dialog-form.test-harness.svelte";

const openDetailsDialog = async () => {
  const onsubmit = vi.fn<(event: SubmitEvent) => void>((event) => {
    event.preventDefault();
  });
  render(DialogForm, { onsubmit });
  const trigger = screen.getByRole("button", { name: "Open details" });

  expect(trigger).toHaveAttribute("type", "button");

  await fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Details" });
  return { dialog, onsubmit };
};

describe("a dialog that holds a form", () => {
  it.each([
    { name: "Done", submissions: 0, type: "button" },
    { name: "Close", submissions: 0, type: "button" },
    { name: "Save", submissions: 1, type: "submit" },
  ])(
    "opens and closes the dialog with $name as a $type button",
    async ({ name, submissions, type }) => {
      const { dialog, onsubmit } = await openDetailsDialog();
      const close = within(dialog).getByRole("button", { name });

      expect(close).toHaveAttribute("type", type);

      await fireEvent.click(close);

      expect(dialog).toHaveAttribute("data-state", "closed");
      expect(onsubmit).toHaveBeenCalledTimes(submissions);
    },
  );
});
