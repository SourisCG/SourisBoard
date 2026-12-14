import { describe, expect, it } from "vitest";
import { Editor, editorViewCtx, parserCtx, rootCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import {
  githubAlertsPlugin,
  githubDetailsPlugins,
  githubMarkdownSerializeConfig,
  githubWikilinksPlugin,
} from "@/features/notes/markdown/markdownGithubPlugins";

describe("markdownGithubPlugins (real Milkdown integration)", () => {
  it("parses and serializes collapsible <details> blocks into a details node", async () => {
    const editor = await Editor.make()
      .use(commonmark)
      .use(githubDetailsPlugins)
      .create();

    const markdown =
      "<details open>\n<summary>Details</summary>\n\nWrite collapsible content here.\n\n</details>\n";

    const nodeTypeNames: string[] = [];
    let summaryAttr = "";
    let serialized = "";

    editor.action((ctx) => {
      const doc = ctx.get(parserCtx)(markdown);
      doc.forEach((child) => {
        nodeTypeNames.push(child.type.name);
        if (child.type.name === "details") {
          summaryAttr = String(child.attrs.summary ?? "");
        }
      });
      serialized = ctx.get(serializerCtx)(doc);
    });

    expect(nodeTypeNames).toContain("details");
    expect(summaryAttr).toBe("Details");
    expect(serialized).toContain("<details open>");
    expect(serialized).toContain("<summary>Details</summary>");
    expect(serialized).toContain("Write collapsible content here.");

    await editor.destroy();
  });

  it("decorates GitHub alert blockquotes and wikilinks in the ProseMirror view", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const editor = await Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, host);
      })
      .use(commonmark)
      .use(githubAlertsPlugin)
      .use(githubWikilinksPlugin)
      .create();

    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const doc = ctx.get(parserCtx)("> [!NOTE]\n> Alert body\n\nSee [[Target Note]]\n");
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content));
    });

    const alertEl = host.querySelector('blockquote[data-github-alert="note"]');
    expect(alertEl).not.toBeNull();

    const wikilinkEl = host.querySelector('[data-wikilink-target="Target Note"]');
    expect(wikilinkEl).not.toBeNull();

    await editor.destroy();
    host.remove();
  });

  it("preserves wikilinks and GitHub alerts without backslash escaping on serialization", async () => {
    const editor = await Editor.make()
      .config(githubMarkdownSerializeConfig)
      .use(commonmark)
      .create();

    let serialized = "";
    editor.action((ctx) => {
      const doc = ctx.get(parserCtx)(
        "See [[Target Note]] and [[Note|Alias]]\n\n> [!NOTE]\n> Alert text\n",
      );
      serialized = ctx.get(serializerCtx)(doc);
    });

    expect(serialized).toContain("[[Target Note]]");
    expect(serialized).toContain("[[Note|Alias]]");
    expect(serialized).not.toContain("\\[\\[");
    expect(serialized).toContain("> [!NOTE]");
    expect(serialized).not.toContain("\\[!NOTE]");

    await editor.destroy();
  });

  it("rescues previously escaped <details> paragraphs into collapsible details nodes", async () => {
    const editor = await Editor.make()
      .use(commonmark)
      .use(githubDetailsPlugins)
      .create();

    const escaped =
      "\\<details open>\n\\<summary>Old\\</summary>\n\nBody\n\n\\</details>\n";
    const nodeTypeNames: string[] = [];
    let summaryAttr = "";

    editor.action((ctx) => {
      const doc = ctx.get(parserCtx)(escaped);
      doc.forEach((child) => {
        nodeTypeNames.push(child.type.name);
        if (child.type.name === "details") {
          summaryAttr = String(child.attrs.summary ?? "");
        }
      });
    });

    expect(nodeTypeNames).toContain("details");
    expect(summaryAttr).toBe("Old");

    await editor.destroy();
  });
});
