import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backlink, TagCount } from "@/features/notes/api/notes";
import i18n from "@/i18n";
import { NoteSidePanel, type NoteSidePanelProps } from "@/features/notes/components/NoteSidePanel";

const backlinks: Backlink[] = [
  {
    path: "notes/beta.md",
    title: "Beta",
    snippet: "Refers to <mark>Alpha</mark>",
  },
];

const tags: TagCount[] = [{ tag: "#project", count: 3 }];

function renderPanel(overrides: Partial<NoteSidePanelProps> = {}) {
  const props: NoteSidePanelProps = {
    backlinks: [],
    backlinksLoading: false,
    backlinksErrorKey: null,
    tags: [],
    tagsLoading: false,
    tagsErrorKey: null,
    onOpenNote: vi.fn(),
    onRetryBacklinks: vi.fn(),
    onRetryTags: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };

  const view = render(<NoteSidePanel {...props} />);
  return { ...view, props };
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

describe("NoteSidePanel", () => {
  it("renders loading states for backlinks and tags", () => {
    renderPanel({ backlinksLoading: true, tagsLoading: true });

    expect(screen.getByText("Loading backlinks…")).toBeInTheDocument();
    expect(screen.getByText("Loading tags…")).toBeInTheDocument();
  });

  it("renders empty states when there are no backlinks or tags", () => {
    renderPanel();

    expect(screen.getByText("No backlinks yet.")).toBeInTheDocument();
    expect(screen.getByText("No tags yet.")).toBeInTheDocument();
  });

  it("renders backlinks and tags, opens a backlink and closes the panel", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({ backlinks, tags });

    const backlinksRegion = screen.getByRole("region", { name: "Backlinks" });
    const backlinkButton = within(backlinksRegion).getByRole("button", {
      name: /Beta/,
    });
    expect(backlinkButton.querySelector("mark")).toHaveTextContent("Alpha");

    const tagsRegion = screen.getByRole("region", { name: "Tags" });
    expect(within(tagsRegion).getByText("#project")).toBeInTheDocument();
    expect(within(tagsRegion).getByTitle("3 notes use this tag")).toHaveTextContent(
      "3",
    );

    await user.click(backlinkButton);
    expect(props.onOpenNote).toHaveBeenCalledWith("notes/beta.md", "Beta");

    await user.click(screen.getByRole("button", { name: "Close details" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("renders errors and retries each section independently", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel({
      backlinksErrorKey: "ioError",
      tagsErrorKey: "permissionDenied",
    });

    const backlinksRegion = screen.getByRole("region", { name: "Backlinks" });
    const tagsRegion = screen.getByRole("region", { name: "Tags" });
    expect(within(backlinksRegion).getByRole("alert")).toHaveTextContent(
      "The note could not be read or written.",
    );
    expect(within(tagsRegion).getByRole("alert")).toHaveTextContent(
      "You do not have permission to access that folder.",
    );

    await user.click(within(backlinksRegion).getByRole("button", { name: "Retry" }));
    await user.click(within(tagsRegion).getByRole("button", { name: "Retry" }));

    expect(props.onRetryBacklinks).toHaveBeenCalledTimes(1);
    expect(props.onRetryTags).toHaveBeenCalledTimes(1);
  });
});
