import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PenTool } from "lucide-react";
import i18n from "@/i18n";
import { DocumentListPanel } from "@/shared/documents/DocumentListPanel";
import type { FileSummary } from "@/shared/documents/documents";

const items: FileSummary[] = [
  { path: "drawings/architecture.excalidraw", title: "Architecture", mtime: 10 },
  { path: "drawings/sprint/wireframe.excalidraw", title: "Wireframe", mtime: 20 },
];

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("DocumentListPanel root and folder actions", () => {
  it("moves a nested item to root when dropped onto the panel body", () => {
    const onMoveItem = vi.fn();
    const { container } = render(
      <DocumentListPanel
        title="Drawings"
        countLabel="2 drawings"
        newLabel="New drawing"
        listLabel="Drawings"
        loadingLabel="Loading…"
        emptyTitle="No drawings"
        emptyBody="Empty"
        icon={<PenTool aria-hidden="true" />}
        items={items}
        folders={["drawings/sprint", "drawings/archive"]}
        loading={false}
        errorKey={null}
        selectedPath={null}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onRetry={vi.fn()}
        open
        rootDirectory="drawings"
        onMoveItem={onMoveItem}
      />,
    );

    const list = screen.getByRole("list", { name: "Drawings" });
    const body = list.parentElement as HTMLElement;
    expect(body).not.toBeNull();

    fireEvent.drop(body, {
      dataTransfer: {
        getData: () => "drawings/sprint/wireframe.excalidraw",
      },
    });

    expect(onMoveItem).toHaveBeenCalledWith(
      "drawings/sprint/wireframe.excalidraw",
      "drawings",
    );
    expect(container).toBeTruthy();
  });

  it("shows Move to root and Move to folder in a nested item context menu", async () => {
    render(
      <DocumentListPanel
        title="Drawings"
        countLabel="2 drawings"
        newLabel="New drawing"
        listLabel="Drawings"
        loadingLabel="Loading…"
        emptyTitle="No drawings"
        emptyBody="Empty"
        icon={<PenTool aria-hidden="true" />}
        items={items}
        folders={["drawings/sprint", "drawings/archive"]}
        loading={false}
        errorKey={null}
        selectedPath={null}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onRetry={vi.fn()}
        open
        rootDirectory="drawings"
        onMoveItem={vi.fn()}
      />,
    );

    const list = screen.getByRole("list", { name: "Drawings" });
    const wireframeBtn = within(list).getByRole("button", { name: /Wireframe/ });
    fireEvent.contextMenu(wireframeBtn);

    expect(
      await screen.findByRole("menuitem", { name: "Move to root" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("menuitem", { name: "Move to folder" }),
    ).toBeInTheDocument();
  });

  it("shows New drawing and New folder when right-clicking empty panel body", async () => {
    render(
      <DocumentListPanel
        title="Drawings"
        countLabel="2 drawings"
        newLabel="New drawing"
        listLabel="Drawings"
        loadingLabel="Loading…"
        emptyTitle="No drawings"
        emptyBody="Empty"
        icon={<PenTool aria-hidden="true" />}
        items={items}
        folders={["drawings/sprint"]}
        loading={false}
        errorKey={null}
        selectedPath={null}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onCreateFolder={vi.fn()}
        onRetry={vi.fn()}
        open
        rootDirectory="drawings"
      />,
    );

    const list = screen.getByRole("list", { name: "Drawings" });
    const body = list.parentElement as HTMLElement;
    fireEvent.contextMenu(body);

    expect(
      await screen.findByRole("menuitem", { name: "New drawing" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("menuitem", { name: "New folder" }),
    ).toBeInTheDocument();
  });

  it("deletes via context menu and focused Delete key, and ignores Delete in inputs", async () => {
    const onDelete = vi.fn();
    render(
      <DocumentListPanel
        title="Drawings"
        countLabel="2 drawings"
        newLabel="New drawing"
        listLabel="Drawings"
        loadingLabel="Loading…"
        emptyTitle="No drawings"
        emptyBody="Empty"
        icon={<PenTool aria-hidden="true" />}
        items={items}
        folders={["drawings/sprint"]}
        loading={false}
        errorKey={null}
        selectedPath={null}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onDelete={onDelete}
        onRetry={vi.fn()}
        open
        rootDirectory="drawings"
      />,
    );

    const list = screen.getByRole("list", { name: "Drawings" });
    const archBtn = within(list).getByRole("button", { name: /Architecture/ });

    // Focused Delete key triggers onDelete
    archBtn.focus();
    fireEvent.keyDown(archBtn, { key: "Delete" });
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(items[0]);

    // Delete inside an input does NOT trigger onDelete
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "Delete", bubbles: true });
    expect(onDelete).toHaveBeenCalledTimes(1);
    input.remove();

    // Context menu Delete item triggers onDelete
    fireEvent.contextMenu(archBtn);
    const deleteItem = await screen.findByRole("menuitem", { name: /Delete/ });
    fireEvent.click(deleteItem);
    expect(onDelete).toHaveBeenCalledTimes(2);
  });

  it("supports copy, cut, and paste in the list panel", async () => {
    const user = userEvent.setup();
    const onDuplicateItem = vi.fn();
    const onMoveItem = vi.fn();
    render(
      <DocumentListPanel
        title="Drawings"
        countLabel="2 drawings"
        newLabel="New drawing"
        listLabel="Drawings"
        loadingLabel="Loading…"
        emptyTitle="No drawings"
        emptyBody="Empty"
        icon={<PenTool aria-hidden="true" />}
        items={items}
        folders={["drawings/sprint"]}
        loading={false}
        errorKey={null}
        selectedPath={null}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onDuplicateItem={onDuplicateItem}
        onMoveItem={onMoveItem}
        onRetry={vi.fn()}
        open
        rootDirectory="drawings"
      />,
    );

    const list = screen.getByRole("list", { name: "Drawings" });
    const archBtn = within(list).getByRole("button", { name: /Architecture/ });
    const folderBtn = within(list).getByRole("button", { name: "sprint" });

    // Copy Architecture and paste into sprint folder
    archBtn.focus();
    await user.keyboard("{Control>}c{/Control}");
    await user.click(folderBtn);
    await user.keyboard("{Control>}v{/Control}");
    expect(onDuplicateItem).toHaveBeenCalledWith(items[0], "drawings/sprint");

    // Cut Architecture and paste into sprint folder
    archBtn.focus();
    await user.keyboard("{Control>}x{/Control}");
    await user.click(folderBtn);
    await user.keyboard("{Control>}v{/Control}");
    expect(onMoveItem).toHaveBeenCalledWith(
      "drawings/architecture.excalidraw",
      "drawings/sprint",
    );
  });
});
