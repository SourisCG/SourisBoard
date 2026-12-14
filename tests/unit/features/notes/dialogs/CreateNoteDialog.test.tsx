import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { CreateNoteDialog } from "@/features/notes/dialogs/CreateNoteDialog";

function renderDialog(
  overrides: Partial<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCreate: (title: string, folder: string | null) => Promise<void>;
  }> = {},
) {
  const onOpenChange = vi.fn();
  const onCreate = vi.fn<(title: string, folder: string | null) => Promise<void>>();
  onCreate.mockResolvedValue(undefined);

  const view = render(
    <CreateNoteDialog
      open
      onOpenChange={overrides.onOpenChange ?? onOpenChange}
      onCreate={overrides.onCreate ?? onCreate}
      {...overrides}
    />,
  );

  return { ...view, onOpenChange, onCreate };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("CreateNoteDialog", () => {
  it("exposes dialog semantics, focuses the title and validates an empty title", async () => {
    const user = userEvent.setup();
    const { onCreate } = renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Create note" });
    expect(dialog).toHaveAccessibleDescription(
      "Choose a title and an optional folder.",
    );

    const title = screen.getByLabelText("Title");
    await waitFor(() => {
      expect(title).toHaveFocus();
    });

    await user.click(within(dialog).getByRole("button", { name: "Create note" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a title for the note.",
    );
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("submits trimmed values and closes on success", async () => {
    const user = userEvent.setup();
    const { onCreate, onOpenChange } = renderDialog();

    await user.type(screen.getByLabelText("Title"), "  My idea  ");
    await user.type(screen.getByLabelText("Folder (optional)"), "  projects  ");
    await user.click(screen.getByRole("button", { name: "Create note" }));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith("My idea", "projects");
    });
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("passes a null folder when the folder is blank", async () => {
    const user = userEvent.setup();
    const { onCreate } = renderDialog();

    await user.type(screen.getByLabelText("Title"), "Root note");
    await user.type(screen.getByLabelText("Folder (optional)"), "   ");
    await user.click(screen.getByRole("button", { name: "Create note" }));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith("Root note", null);
    });
  });

  it("shows mapped backend errors and stays open", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn<(title: string, folder: string | null) => Promise<void>>();
    onCreate.mockRejectedValue(new Error("invalid_name"));
    const { onOpenChange } = renderDialog({ onCreate });

    await user.type(screen.getByLabelText("Title"), "Bad/name");
    await user.click(screen.getByRole("button", { name: "Create note" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That name is not valid for a note.",
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Create note" })).toBeEnabled();
  });

  it("cancels without creating and closes with Escape", async () => {
    const user = userEvent.setup();
    const { onCreate, onOpenChange } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onCreate).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
