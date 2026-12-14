import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Dialog } from "@/shared/ui/Dialog";

function ControlledDialog({
  onOpenChange,
}: {
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(true);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        onOpenChange?.(nextOpen);
      }}
      title="Create note"
      description="Give your note a title to get started."
      footer={<button type="button">Save</button>}
    >
      <p>Dialog body</p>
    </Dialog>
  );
}

function FocusHarness() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Focus dialog"
        description="Focus should stay inside."
      >
        <button type="button">Inside action</button>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  it("renders the title, description, body and footer when open", () => {
    render(<ControlledDialog />);

    const dialog = screen.getByRole("dialog", { name: "Create note" });
    expect(dialog).toHaveAccessibleDescription(
      "Give your note a title to get started.",
    );
    expect(screen.getByText("Dialog body")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("does not render dialog content when closed", () => {
    render(
      <Dialog
        open={false}
        onOpenChange={vi.fn()}
        title="Hidden"
        description="Nothing to see"
      />,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes through the close button and calls onOpenChange", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ControlledDialog onOpenChange={onOpenChange} />);

    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton).toHaveAttribute("aria-label", "Close");
    expect(closeButton).toHaveAttribute("title", "Close");

    await user.click(closeButton);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("moves focus into the dialog when opened and closes with Escape", async () => {
    const user = userEvent.setup();
    render(<FocusHarness />);

    const trigger = screen.getByRole("button", { name: "Open dialog" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Focus dialog" });
    await waitFor(() => {
      expect(dialog).toContainElement(document.activeElement as HTMLElement | null);
    });

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
  });

  it("restores focus to the trigger after closing from the close button", async () => {
    const user = userEvent.setup();
    render(<FocusHarness />);

    const trigger = screen.getByRole("button", { name: "Open dialog" });
    await user.click(trigger);

    await screen.findByRole("dialog", { name: "Focus dialog" });
    await user.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
  });
});
