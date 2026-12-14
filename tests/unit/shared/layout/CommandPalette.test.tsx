import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileSummary } from "@/shared/documents/documents";
import type { NoteSummary } from "@/features/notes/api/notes";
import type { SidebarSection } from "@/shared/layout/Sidebar";
import i18n from "@/i18n";
import { CommandPalette } from "@/shared/layout/CommandPalette";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notes?: NoteSummary[];
  drawings?: FileSummary[];
  canvases?: FileSummary[];
  loading?: boolean;
  errorKey?: string | null;
  onOpenNote: (path: string, title: string) => void;
  onOpenDrawing: (path: string, title: string) => void;
  onOpenCanvas: (path: string, title: string) => void;
  onCreateNote: () => void;
  onCreateDrawing: () => void;
  onCreateCanvas: () => void;
  onNavigate: (section: SidebarSection) => void;
}

const notes: NoteSummary[] = [
  { path: "notes/plan.md", title: "Plan", mtime: 1 },
  { path: "notes/retro.md", title: "Retro", mtime: 2 },
];

const drawings: FileSummary[] = [
  { path: "drawings/sketch.excalidraw", title: "Sketch", mtime: 3 },
];

const canvases: FileSummary[] = [
  { path: "canvases/board.canvas.json", title: "Board", mtime: 4 },
];

function renderPalette(overrides: Partial<CommandPaletteProps> = {}) {
  const props: CommandPaletteProps = {
    open: true,
    onOpenChange: vi.fn(),
    notes,
    drawings,
    canvases,
    loading: false,
    errorKey: null,
    onOpenNote: vi.fn(),
    onOpenDrawing: vi.fn(),
    onOpenCanvas: vi.fn(),
    onCreateNote: vi.fn(),
    onCreateDrawing: vi.fn(),
    onCreateCanvas: vi.fn(),
    onNavigate: vi.fn(),
    ...overrides,
  };

  const view = render(<CommandPalette {...props} />);
  return {
    ...view,
    props,
    rerenderWith: (next: Partial<CommandPaletteProps>) =>
      view.rerender(<CommandPalette {...props} {...next} />),
  };
}

function searchBox(): HTMLElement {
  return screen.getByRole("searchbox", {
    name: "Search commands and files",
  });
}

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("CommandPalette", () => {
  it("renders nothing while closed", () => {
    renderPalette({ open: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("opens from the global Ctrl+K and Cmd+K shortcuts", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette({ open: false });

    await user.keyboard("{Control>}k{/Control}");
    expect(props.onOpenChange).toHaveBeenCalledWith(true);

    await user.keyboard("{Meta>}k{/Meta}");
    expect(props.onOpenChange).toHaveBeenCalledTimes(2);
    expect(props.onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it("renders grouped notes, drawings, canvases, and actions", async () => {
    renderPalette();

    expect(
      screen.getByRole("dialog", { name: "Command palette" }),
    ).toBeInTheDocument();

    const notesList = screen.getByRole("list", { name: "Notes" });
    expect(
      within(notesList).getByRole("button", { name: "Open note “Plan”" }),
    ).toBeInTheDocument();

    const drawingsList = screen.getByRole("list", { name: "Drawings" });
    expect(
      within(drawingsList).getByRole("button", {
        name: "Open drawing “Sketch”",
      }),
    ).toBeInTheDocument();

    const canvasesList = screen.getByRole("list", { name: "Canvases" });
    expect(
      within(canvasesList).getByRole("button", {
        name: "Open canvas “Board”",
      }),
    ).toBeInTheDocument();

    const actions = screen.getByRole("list", { name: "Actions" });
    expect(
      within(actions).getByRole("button", { name: "Create note" }),
    ).toBeInTheDocument();
    expect(
      within(actions).getByRole("button", { name: "Create drawing" }),
    ).toBeInTheDocument();
    expect(
      within(actions).getByRole("button", { name: "Create canvas" }),
    ).toBeInTheDocument();
    expect(
      within(actions).getByRole("button", { name: "Go to Favorites" }),
    ).toBeInTheDocument();
    expect(
      within(actions).getByRole("button", { name: "Go to Tags" }),
    ).toBeInTheDocument();
  });

  it("filters notes, drawings, canvases, and actions together", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(searchBox(), "plan");
    expect(
      screen.getByRole("button", { name: "Open note “Plan”" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open note “Retro”" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open drawing “Sketch”" }),
    ).not.toBeInTheDocument();

    await user.clear(searchBox());
    await user.type(searchBox(), "sketch");
    expect(
      screen.getByRole("button", { name: "Open drawing “Sketch”" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open note “Plan”" }),
    ).not.toBeInTheDocument();

    await user.clear(searchBox());
    await user.type(searchBox(), "board");
    expect(
      screen.getByRole("button", { name: "Open canvas “Board”" }),
    ).toBeInTheDocument();

    await user.clear(searchBox());
    await user.type(searchBox(), "favorites");
    expect(
      screen.getByRole("button", { name: "Go to Favorites" }),
    ).toBeInTheDocument();
  });

  it("opens the first matching note with Enter", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette();

    await user.type(searchBox(), "plan");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(props.onOpenNote).toHaveBeenCalledWith("notes/plan.md", "Plan");
    });
  });

  it("triggers creation and navigation actions by click and Enter", async () => {
    const user = userEvent.setup();
    const { props } = renderPalette();

    await user.click(screen.getByRole("button", { name: "Create canvas" }));
    expect(props.onCreateCanvas).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Go to Favorites" }));
    expect(props.onNavigate).toHaveBeenCalledWith("favorites");

    await user.clear(searchBox());
    await user.type(searchBox(), "create drawing");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(props.onCreateDrawing).toHaveBeenCalledTimes(1);
    });
  });

  it("closes on Escape and reports loading and error states", async () => {
    const user = userEvent.setup();
    const { props, rerenderWith } = renderPalette();

    await user.keyboard("{Escape}");
    expect(props.onOpenChange).toHaveBeenCalledWith(false);

    rerenderWith({ loading: true, notes: [], drawings: [], canvases: [] });
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");

    rerenderWith({ loading: false, errorKey: "ioError" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The note could not be read or written.",
    );
  });

  it("opens on Ctrl+Shift+P and navigates results with ArrowDown and ArrowUp", async () => {
    const user = userEvent.setup();
    const { props, rerenderWith } = renderPalette({ open: false });

    await user.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
    expect(props.onOpenChange).toHaveBeenCalledWith(true);

    rerenderWith({ open: true });
    await waitFor(() => expect(searchBox()).toHaveFocus());

    await user.keyboard("{ArrowDown}{Enter}");
    expect(props.onOpenNote).toHaveBeenCalledWith("notes/retro.md", "Retro");
  });
});
