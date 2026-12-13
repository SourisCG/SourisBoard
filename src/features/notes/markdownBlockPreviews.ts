let mermaidCounter = 0;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderMarkdownCodePreview(
  language: string,
  content: string,
  isDark: boolean,
  applyPreview: (value: null | string | HTMLElement) => void,
): void | null | string | HTMLElement {
  const normalized = language.trim().toLowerCase();
  if (!normalized || !content.trim()) {
    return null;
  }

  if (normalized === "mermaid") {
    const id = `souris-mermaid-${++mermaidCounter}`;
    void import("mermaid")
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isDark ? "dark" : "default",
          flowchart: {
            htmlLabels: false,
          },
        });
        const { svg } = await mermaid.render(id, content);
        applyPreview(svg);
      })
      .catch((cause: unknown) => {
        const message =
          cause instanceof Error
            ? `Mermaid error: ${cause.message}`
            : "Could not render Mermaid diagram.";
        const color = isDark ? "#ff5555" : "#cb3a2a";
        applyPreview(
          `<div style="color:${color};font-size:13px;padding:8px 12px;">${escapeHtml(message)}</div>`,
        );
      });

    return undefined;
  }

  return null;
}
