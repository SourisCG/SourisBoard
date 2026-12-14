import { describe, expect, it, vi } from "vitest";
import { renderMarkdownCodePreview } from "@/features/notes/markdown/markdownBlockPreviews";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async () => ({ svg: '<svg data-testid="mermaid-svg"></svg>' })),
  },
}));

describe("renderMarkdownCodePreview", () => {
  it("returns null for non-mermaid blocks so Milkdown does not show a loading state or strip interactive widgets", () => {
    expect(
      renderMarkdownCodePreview("javascript", "const x = 1;", true, vi.fn()),
    ).toBeNull();
    expect(
      renderMarkdownCodePreview("rust", "fn main() {}", false, vi.fn()),
    ).toBeNull();
    expect(
      renderMarkdownCodePreview(
        "geojson",
        '{"type":"Point","coordinates":[0,0]}',
        true,
        vi.fn(),
      ),
    ).toBeNull();
    expect(
      renderMarkdownCodePreview(
        "video",
        "https://youtu.be/dQw4w9WgXcQ",
        true,
        vi.fn(),
      ),
    ).toBeNull();
  });

  it("renders mermaid diagrams asynchronously as SVG strings via applyPreview", async () => {
    const applyPreview = vi.fn();
    const syncResult = renderMarkdownCodePreview(
      "mermaid",
      "flowchart TD\n  A-->B",
      true,
      applyPreview,
    );

    expect(syncResult).toBeUndefined();
    await vi.waitFor(() => {
      expect(applyPreview).toHaveBeenCalledWith(
        '<svg data-testid="mermaid-svg"></svg>',
      );
    });
  });
});
