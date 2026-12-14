import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SnippetText } from "@/shared/ui/SnippetText";

describe("SnippetText", () => {
  it("renders plain snippets without highlight markup", () => {
    const { container } = render(<SnippetText text="Plain snippet" />);

    expect(container).toHaveTextContent("Plain snippet");
    expect(container.querySelector("mark")).toBeNull();
  });

  it("renders safe mark segments as highlight elements", () => {
    const { container } = render(
      <SnippetText text="before <MARK>match</Mark> after" />,
    );

    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent("match");
    expect(container).toHaveTextContent("before match after");
    expect(container.textContent).not.toContain("<mark>");
    expect(container.textContent).not.toContain("</mark>");
  });

  it("treats injected HTML as text and never creates executable elements", () => {
    const injected =
      '<img src=x onerror="alert(1)"> <script>alert(1)</script> <mark>safe</mark>';
    const { container } = render(<SnippetText text={injected} />);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container).toHaveTextContent('<img src=x onerror="alert(1)">');
    expect(container).toHaveTextContent("<script>alert(1)</script>");
    expect(container.querySelector("mark")).toHaveTextContent("safe");
  });

  it("does not drop text when highlight markers are unbalanced", () => {
    const { container } = render(
      <SnippetText text="<mark>open highlight without close" />,
    );

    expect(container.querySelector("mark")).toHaveTextContent(
      "open highlight without close",
    );
    expect(container.textContent).not.toContain("<mark>");
  });

  it("drops stray closing markers instead of rendering them literally", () => {
    const { container } = render(<SnippetText text="text</mark>after" />);

    expect(container).toHaveTextContent("textafter");
    expect(container.textContent).not.toContain("</mark>");
    expect(container.querySelector("mark")).toBeNull();
  });
});
