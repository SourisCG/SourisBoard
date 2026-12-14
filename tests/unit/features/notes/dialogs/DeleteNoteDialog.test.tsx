import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { DeleteNoteDialog } from "@/features/notes/dialogs/DeleteNoteDialog";

function renderDialog(
  overrides: Partial<{
    noteTitle: string;
    onOpenChange: (open: boolean) => void;
    onConfirm: () => Promise<void>;
  }> = {},
) {
  const onOpenChange = vi.fn();
  const onConfirm = vi.fn<() => Promise<void>>();
  onConfirm.mockResolvedValue(undefined);

  const view = render(
    <DeleteNoteDialog
      open
      onOpenChange={overrides.onOpenChange ?? onOpenChange}
      noteTitle={overrides.noteTitle ?? "Alpha"}
      onConfirm={overrides.onConfirm ?? onConfirm}
    />,
  );

  return { ...view, onOpenChange, onConfirm };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("DeleteNoteDialog", () => {
  it("renders the note title in an accessible confirmation dialog", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Move note to trash?" });
    expect(dialog).toHaveAccessibleDescription(
      "“Alpha” will be moved to the trash.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Move to trash" }),
    ).toBeInTheDocument();
  });

  it("falls back to an untitled label", () => {
    renderDialog({ noteTitle: "" });

    expect(
      screen.getByText("“Untitled” will be moved to the trash."),
    ).toBeInTheDocument();
  });

  it("confirms deletion and closes on success", async () => {
    const user = userEvent.setup();
    const { onConfirm, onOpenChange } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Move to trash" }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("shows mapped errors and keeps the dialog open when deletion fails", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn<() => Promise<void>>();
    onConfirm.mockRejectedValue(new Error("permission_denied"));
    const { onOpenChange } = renderDialog({ onConfirm });

    await user.click(screen.getByRole("button", { name: "Move to trash" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission to access that folder.",
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Move to trash" })).toBeEnabled();
  });

  it("cancels and closes with Escape without confirming", async () => {
    const user = userEvent.setup();
    const { onConfirm, onOpenChange } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
