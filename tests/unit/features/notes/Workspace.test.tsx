import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { Workspace } from "@/features/notes/Workspace";

const vault: VaultSummary = {
  id: "vault-1",
  name: "Product notes",
  path: "/home/souris/Vaults/Product",
  lastOpenedAt: "2026-01-15T10:00:00.000Z",
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("Workspace", () => {
  it("renders the vault name, path and empty state", () => {
    render(<Workspace vault={vault} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Product notes" }),
    ).toBeInTheDocument();
    expect(screen.getByText("/home/souris/Vaults/Product")).toBeInTheDocument();
    expect(screen.getByText("Git-friendly")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Your vault is ready" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Create your first note or sketch an idea."),
    ).toBeInTheDocument();
  });

  it("renders the Git badge and empty state in Spanish", async () => {
    await i18n.changeLanguage("es");
    render(<Workspace vault={vault} />);

    expect(screen.getByText("Compatible con Git")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Tu vault está listo" }),
    ).toBeInTheDocument();
  });

  it("disables the actions when no handlers are provided", () => {
    render(<Workspace vault={vault} />);

    expect(screen.getByRole("button", { name: "Create a note" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Create a drawing" })).toBeDisabled();
  });

  it("enables the actions and fires the handlers when provided", async () => {
    const user = userEvent.setup();
    const onNewNote = vi.fn();
    const onNewDrawing = vi.fn();
    render(
      <Workspace vault={vault} onNewNote={onNewNote} onNewDrawing={onNewDrawing} />,
    );

    const newNote = screen.getByRole("button", { name: "Create a note" });
    const newDrawing = screen.getByRole("button", {
      name: "Create a drawing",
    });

    expect(newNote).toBeEnabled();
    expect(newDrawing).toBeEnabled();

    await user.click(newNote);
    await user.click(newDrawing);

    expect(onNewNote).toHaveBeenCalledTimes(1);
    expect(onNewDrawing).toHaveBeenCalledTimes(1);
  });
});
