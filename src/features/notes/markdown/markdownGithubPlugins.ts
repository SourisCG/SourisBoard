import type { Ctx } from "@milkdown/kit/ctx";
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { htmlSchema } from "@milkdown/kit/preset/commonmark";
import { $nodeSchema, $prose, $remark, $view } from "@milkdown/kit/utils";
import { parseVideoEmbedUrl, resolveVaultAssetUrl } from "@/features/notes/api/assets";
import { renderGeoJsonMap } from "@/features/notes/markdown/markdownMapPreview";

export type GitHubAlertKind = "note" | "tip" | "important" | "warning" | "caution";

const ALERT_PATTERN = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s|$)/i;

const ALERT_TITLES: Record<GitHubAlertKind, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

const ALERT_ICON_PATHS: Record<GitHubAlertKind, string> = {
  note: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 15h-2v-6h2v6Zm0-8h-2V7h2v2Z",
  tip: "M9 21h6v-1H9v1Zm3-19a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2Z",
  important:
    "M12 2L2 7v6c0 5.55 3.84 10.74 10 12 6.16-1.26 10-6.45 10-12V7l-10-5Zm1 14h-2v-2h2v2Zm0-4h-2V7h2v5Z",
  warning:
    "M1 21h22L12 2 1 21Zm12-3h-2v-2h2v2Zm0-4h-2v-4h2v4Z",
  caution:
    "M15.73 3H8.27L3 8.27v7.46L8.27 21h7.46L21 15.73V8.27L15.73 3ZM13 17h-2v-2h2v2Zm0-4h-2V7h2v6Z",
};

function createAlertBadge(kind: GitHubAlertKind): HTMLElement {
  const badge = document.createElement("span");
  badge.setAttribute("data-github-alert-badge", kind);
  badge.contentEditable = "false";

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("d", ALERT_ICON_PATHS[kind]);
  svg.appendChild(path);

  const text = document.createElement("span");
  text.textContent = ALERT_TITLES[kind];

  badge.appendChild(svg);
  badge.appendChild(text);
  return badge;
}

const githubAlertsKey = new PluginKey("souris-github-alerts");

function buildAlertDecorations(doc: Parameters<typeof DecorationSet.create>[0]) {
  if (!doc.textContent.includes("[!")) {
    return DecorationSet.empty;
  }
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name !== "blockquote" || node.childCount === 0) {
      return;
    }
    const firstChild = node.firstChild;
    if (!firstChild || firstChild.type.name !== "paragraph") {
      return;
    }
    const match = ALERT_PATTERN.exec(firstChild.textContent);
    if (!match?.[1]) {
      return;
    }
    const kind = match[1].toLowerCase() as GitHubAlertKind;
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        "data-github-alert": kind,
      }),
    );

    const tokenLength = `[!${match[1]}]`.length;
    const textStart = pos + 2;
    const textEnd = textStart + tokenLength;
    if (textEnd <= pos + node.nodeSize) {
      decorations.push(
        Decoration.inline(textStart, textEnd, {
          "data-github-alert-marker": "true",
        }),
      );
      decorations.push(
        Decoration.widget(textStart, () => createAlertBadge(kind), {
          side: -1,
        }),
      );
    }
  });

  return DecorationSet.create(doc, decorations);
}

export const githubAlertsPlugin = $prose(
  () =>
    new Plugin({
      key: githubAlertsKey,
      state: {
        init: (_config, state) => buildAlertDecorations(state.doc),
        apply: (tr, old) => {
          if (!tr.docChanged) {
            return old;
          }
          if (!tr.doc.textContent.includes("[!")) {
            return old === DecorationSet.empty ? old : DecorationSet.empty;
          }
          return buildAlertDecorations(tr.doc);
        },
      },
      props: {
        decorations: (state) => githubAlertsKey.getState(state),
      },
    }),
);

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
  summary?: string;
  open?: boolean;
  [key: string]: unknown;
}

function extractSummaryAndRest(html: string): {
  summary: string;
  open: boolean;
  remainder: string;
  selfContained: boolean;
} | null {
  const openMatch = /^\s*<details(\s[^>]*)?>/i.exec(html);
  if (!openMatch) {
    return null;
  }
  const attrs = openMatch[1] ?? "";
  const open = !/\bopen\s*=\s*["']?false/i.test(attrs);
  let rest = html.slice(openMatch[0].length);
  let summary = "Details";
  const summaryMatch = /^\s*<summary>([\s\S]*?)<\/summary>/i.exec(rest);
  if (summaryMatch) {
    summary = summaryMatch[1]?.trim() || "Details";
    rest = rest.slice(summaryMatch[0].length);
  }
  const closeIdx = rest.search(/<\/details>\s*$/i);
  if (closeIdx >= 0) {
    return {
      summary,
      open,
      remainder: rest.slice(0, closeIdx).trim(),
      selfContained: true,
    };
  }
  return {
    summary,
    open,
    remainder: rest.trim(),
    selfContained: false,
  };
}

function isDetailsTagHtml(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  return (
    /^<details(\s[^>]*)?>(\s*<summary>[\s\S]*?<\/summary>)?/i.test(trimmed) ||
    /^<summary>[\s\S]*?<\/summary>$/i.test(trimmed) ||
    /^<\/details>$/i.test(trimmed)
  );
}

function extractSoloHtml(node: MdastNode): string | null {
  if (node.type === "html" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "paragraph" && Array.isArray(node.children)) {
    const parts: string[] = [];
    let hasHtml = false;
    let hasNonWhitespaceText = false;
    for (const child of node.children) {
      if (child.type === "html" && typeof child.value === "string") {
        hasHtml = true;
        parts.push(child.value);
      } else if (child.type === "break") {
        parts.push("\n");
      } else if (child.type === "text" && typeof child.value === "string") {
        if (child.value.trim() !== "") {
          hasNonWhitespaceText = true;
        }
        parts.push(child.value);
      } else {
        return null;
      }
    }
    const joined = parts.join("");
    if ((hasHtml && !hasNonWhitespaceText) || isDetailsTagHtml(joined)) {
      return joined;
    }
    return null;
  }
  return null;
}

function foldDetailsNodes(parent: MdastNode): void {
  if (!Array.isArray(parent.children)) {
    return;
  }

  const next: MdastNode[] = [];
  let i = 0;
  while (i < parent.children.length) {
    const child = parent.children[i];
    if (!child) {
      i += 1;
      continue;
    }

    const soloHtml = extractSoloHtml(child);
    if (soloHtml !== null) {
      const parsed = extractSummaryAndRest(soloHtml);
      if (parsed) {
        if (parsed.selfContained) {
          next.push({
            type: "details",
            summary: parsed.summary,
            open: parsed.open,
            children: parsed.remainder
              ? [{ type: "paragraph", children: [{ type: "text", value: parsed.remainder }] }]
              : [{ type: "paragraph", children: [] }],
          });
          i += 1;
          continue;
        }

        const inner: MdastNode[] = [];
        if (parsed.remainder) {
          inner.push({
            type: "paragraph",
            children: [{ type: "text", value: parsed.remainder }],
          });
        }
        let j = i + 1;
        let closed = false;
        while (j < parent.children.length) {
          const candidate = parent.children[j];
          const candidateHtml = candidate ? extractSoloHtml(candidate) : null;
          if (candidateHtml !== null && /<\/details>/i.test(candidateHtml)) {
            closed = true;
            j += 1;
            break;
          }
          if (candidate) {
            if (inner.length === 0 && candidateHtml !== null) {
              const summaryMatch = /^\s*<summary>([\s\S]*?)<\/summary>\s*$/i.exec(
                candidateHtml,
              );
              if (summaryMatch) {
                parsed.summary = summaryMatch[1]?.trim() || parsed.summary;
                j += 1;
                continue;
              }
            }
            inner.push(candidate);
          }
          j += 1;
        }

        if (closed) {
          next.push({
            type: "details",
            summary: parsed.summary,
            open: parsed.open,
            children:
              inner.length > 0 ? inner : [{ type: "paragraph", children: [] }],
          });
          i = j;
          continue;
        }
      }
    }

    foldDetailsNodes(child);
    next.push(child);
    i += 1;
  }

  parent.children = next;
}

export const remarkDetailsPlugin = $remark(
  "sourisRemarkDetails",
  () => () => (tree) => {
    foldDetailsNodes(tree as unknown as MdastNode);
  },
);

export const detailsSchema = $nodeSchema("details", () => ({
  group: "block",
  content: "block+",
  defining: true,
  attrs: {
    summary: { default: "Details" },
    open: { default: true },
  },
  parseDOM: [
    {
      tag: "details",
      getAttrs: (dom) => {
        if (!(dom instanceof HTMLElement)) {
          return { summary: "Details", open: true };
        }
        const summaryEl = dom.querySelector(":scope > summary");
        return {
          summary:
            dom.dataset.summary ||
            summaryEl?.textContent?.trim() ||
            "Details",
          open: dom.hasAttribute("open"),
        };
      },
    },
  ],
  toDOM: (node) => [
    "details",
    {
      "data-details-block": "true",
      "data-summary": String(node.attrs.summary || "Details"),
      ...(node.attrs.open ? { open: "" } : {}),
    },
    ["summary", String(node.attrs.summary || "Details")],
    ["div", { "data-details-content": "true" }, 0],
  ],
  parseMarkdown: {
    match: (node) => node.type === "details",
    runner: (state, node, type) => {
      const mdNode = node as unknown as MdastNode;
      state.openNode(type, {
        summary: mdNode.summary || "Details",
        open: mdNode.open ?? true,
      });
      state.next(mdNode.children ?? []);
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "details",
    runner: (state, node) => {
      const summary = String(node.attrs.summary || "Details").replace(/[<>]/g, "");
      const openAttr = node.attrs.open ? " open" : "";
      state.addNode("html", undefined, `<details${openAttr}>\n<summary>${summary}</summary>`);
      state.next(node.content);
      state.addNode("html", undefined, "</details>");
    },
  },
}));

export const detailsViewPlugin = $view(detailsSchema.node, () => (node, view, getPos) => {
  const dom = document.createElement("div");
  dom.setAttribute("data-details-block", "true");
  dom.setAttribute("data-open", node.attrs.open ? "true" : "false");

  const header = document.createElement("div");
  header.setAttribute("data-details-header", "true");
  header.contentEditable = "false";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.setAttribute("aria-label", "Toggle details");
  toggleBtn.setAttribute("data-details-toggle", "true");
  toggleBtn.textContent = node.attrs.open ? "▾" : "▸";

  const summaryInput = document.createElement("input");
  summaryInput.type = "text";
  summaryInput.setAttribute("data-details-summary", "true");
  summaryInput.value = String(node.attrs.summary || "Details");
  summaryInput.setAttribute("aria-label", "Details summary");

  const contentDOM = document.createElement("div");
  contentDOM.setAttribute("data-details-content", "true");
  contentDOM.style.display = node.attrs.open ? "block" : "none";

  let currentNode = node;

  toggleBtn.addEventListener("mousedown", (event) => event.preventDefault());
  toggleBtn.addEventListener("click", () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number") {
      return;
    }
    const nextOpen = !currentNode.attrs.open;
    view.dispatch(
      view.state.tr.setNodeMarkup(pos, undefined, {
        ...currentNode.attrs,
        open: nextOpen,
      }),
    );
  });

  summaryInput.addEventListener("input", () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number") {
      return;
    }
    view.dispatch(
      view.state.tr.setNodeMarkup(pos, undefined, {
        ...currentNode.attrs,
        summary: summaryInput.value,
      }),
    );
  });

  header.appendChild(toggleBtn);
  header.appendChild(summaryInput);
  dom.appendChild(header);
  dom.appendChild(contentDOM);

  return {
    dom,
    contentDOM,
    update: (updatedNode) => {
      if (updatedNode.type !== currentNode.type) {
        return false;
      }
      currentNode = updatedNode;
      const isOpen = Boolean(updatedNode.attrs.open);
      dom.setAttribute("data-open", isOpen ? "true" : "false");
      toggleBtn.textContent = isOpen ? "▾" : "▸";
      contentDOM.style.display = isOpen ? "block" : "none";
      const nextSummary = String(updatedNode.attrs.summary || "");
      if (summaryInput.value !== nextSummary && document.activeElement !== summaryInput) {
        summaryInput.value = nextSummary;
      }
      return true;
    },
    stopEvent: (event) =>
      event.target === summaryInput || event.target === toggleBtn,
  };
});

function parseHtmlVideoSrc(raw: string): string | null {
  const videoTag = /<video\b([^>]*)>/i.exec(raw);
  if (!videoTag) {
    return null;
  }
  const attrs = videoTag[1] ?? "";
  const srcMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
  if (srcMatch) {
    return (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "").trim() || null;
  }
  const sourceMatch =
    /<source\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(raw);
  return (sourceMatch?.[1] ?? sourceMatch?.[2] ?? sourceMatch?.[3] ?? "").trim() || null;
}

function parseKbdText(raw: string): string | null {
  const match = /^\s*<kbd>([\s\S]*?)<\/kbd>\s*$/i.exec(raw);
  return match ? (match[1] ?? "") : null;
}

export const githubHtmlViewPlugin = $view(htmlSchema.node, () => (node) => {
  const raw = String(node.attrs.value ?? "");
  const videoSrc = parseHtmlVideoSrc(raw);

  if (videoSrc) {
    const wrap = document.createElement("span");
    wrap.setAttribute("data-type", "html");
    wrap.setAttribute("data-html-video", "true");
    wrap.contentEditable = "false";

    const embed = parseVideoEmbedUrl(videoSrc);
    if (embed?.kind === "youtube" || embed?.kind === "vimeo") {
      const iframe = document.createElement("iframe");
      iframe.src = embed.src;
      iframe.title = "Embedded video";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.setAttribute(
        "sandbox",
        "allow-scripts allow-same-origin allow-presentation allow-popups",
      );
      iframe.allow =
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
      wrap.appendChild(iframe);
    } else if (embed?.kind === "native") {
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.playsInline = true;
      void resolveVaultAssetUrl(embed.src).then((resolved) => {
        video.src = resolved;
      });
      wrap.appendChild(video);
    } else {
      wrap.textContent = raw;
    }
    return { dom: wrap };
  }

  const kbdText = parseKbdText(raw);
  if (kbdText !== null) {
    const kbd = document.createElement("kbd");
    kbd.setAttribute("data-type", "html");
    kbd.textContent = kbdText;
    return { dom: kbd };
  }

  const span = document.createElement("span");
  span.setAttribute("data-type", "html");
  span.setAttribute("data-value", raw);
  span.textContent = raw;
  return { dom: span };
});

export const githubDetailsPlugins = [
  remarkDetailsPlugin,
  detailsSchema,
  detailsViewPlugin,
].flat();

export function githubMarkdownSerializeConfig(ctx: Ctx): void {
  ctx.update(remarkStringifyOptionsCtx, (prev) => {
    const prevText = prev.handlers?.text;
    return {
      ...prev,
      handlers: {
        ...prev.handlers,
        text: (node, parent, state, info) => {
          const out = prevText
            ? prevText(node, parent, state, info)
            : state.safe(node.value, info);
          return out
            .replace(/\\\[\\\[([^[\]\n]+?)\\?\]\\?\]/g, "[[$1]]")
            .replace(/\\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\?\]/gi, "[!$1]");
        },
      },
    };
  });
}

function parseVideoBlockContent(content: string): {
  url: string;
  caption: string;
} {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let url = "";
  let caption = "";
  for (const line of lines) {
    if (/^src\s*:/i.test(line)) {
      url = line.replace(/^src\s*:/i, "").trim();
    } else if (/^caption\s*:/i.test(line)) {
      caption = line.replace(/^caption\s*:/i, "").trim();
    } else if (!url) {
      url = line;
    }
  }
  return { url, caption };
}

function renderVideoWidget(content: string, isDark: boolean): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-interactive-block", "video");
  wrapper.contentEditable = "false";

  const { url, caption } = parseVideoBlockContent(content);
  const embed = parseVideoEmbedUrl(url);

  if (!embed) {
    const empty = document.createElement("div");
    empty.style.padding = "12px 14px";
    empty.style.fontSize = "13px";
    empty.style.color = isDark ? "#b8b4d0" : "#5d6488";
    empty.textContent =
      "Enter a valid video URL (assets/..., https://..., YouTube, or Vimeo).";
    wrapper.appendChild(empty);
    return wrapper;
  }

  const frameBox = document.createElement("div");
  frameBox.style.position = "relative";
  frameBox.style.width = "100%";
  frameBox.style.aspectRatio = "16 / 9";
  frameBox.style.borderRadius = "10px";
  frameBox.style.overflow = "hidden";
  frameBox.style.background = "#14151c";

  if (embed.kind === "native") {
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.style.width = "100%";
    video.style.height = "100%";
    video.style.display = "block";
    void resolveVaultAssetUrl(embed.src).then((resolved) => {
      video.src = resolved;
    });
    frameBox.appendChild(video);
  } else {
    const iframe = document.createElement("iframe");
    iframe.src = embed.src;
    iframe.title = caption || "Embedded video";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-presentation allow-popups",
    );
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    frameBox.appendChild(iframe);
  }

  wrapper.appendChild(frameBox);

  if (caption) {
    const cap = document.createElement("div");
    cap.style.fontSize = "12px";
    cap.style.marginTop = "6px";
    cap.style.color = isDark ? "#b8b4d0" : "#5d6488";
    cap.style.textAlign = "center";
    cap.textContent = caption;
    wrapper.appendChild(cap);
  }

  return wrapper;
}

const interactiveBlocksKey = new PluginKey("souris-interactive-code-blocks");

export function createInteractiveCodeBlocksPlugin(getIsDark: () => boolean) {
  const computeSignature = (doc: Parameters<typeof DecorationSet.create>[0]) => {
    const isDark = getIsDark();
    const parts: string[] = [isDark ? "1" : "0"];
    doc.descendants((node, pos) => {
      if (node.type.name !== "code_block") {
        return;
      }
      const language = String(node.attrs.language ?? "")
        .trim()
        .toLowerCase();
      if (
        language !== "geojson" &&
        language !== "topojson" &&
        language !== "video"
      ) {
        return;
      }
      const text = node.textContent;
      if (!text.trim()) {
        return;
      }
      parts.push(`${pos + node.nodeSize}:${language}:${text}`);
    });
    return parts.join("\0");
  };

  const buildDecorations = (doc: Parameters<typeof DecorationSet.create>[0]) => {
    const decorations: Decoration[] = [];
    const isDark = getIsDark();

    doc.descendants((node, pos) => {
      if (node.type.name !== "code_block") {
        return;
      }
      const language = String(node.attrs.language ?? "")
        .trim()
        .toLowerCase();
      const text = node.textContent;
      if (!text.trim()) {
        return;
      }
      if (
        language !== "geojson" &&
        language !== "topojson" &&
        language !== "video"
      ) {
        return;
      }

      const widgetPos = pos + node.nodeSize;
      decorations.push(
        Decoration.widget(
          widgetPos,
          () => {
            if (language === "video") {
              return renderVideoWidget(text, isDark);
            }
            const wrap = document.createElement("div");
            wrap.setAttribute("data-interactive-block", language);
            wrap.contentEditable = "false";
            wrap.appendChild(renderGeoJsonMap(text, isDark));
            return wrap;
          },
          {
            key: `${language}:${isDark}:${text}`,
            side: -1,
          },
        ),
      );
    });

    return DecorationSet.create(doc, decorations);
  };

  return $prose(
    () =>
      new Plugin<{ signature: string; decorations: DecorationSet }>({
        key: interactiveBlocksKey,
        state: {
          init: (_config, state) => ({
            signature: computeSignature(state.doc),
            decorations: buildDecorations(state.doc),
          }),
          apply: (tr, old) => {
            if (!tr.docChanged) {
              return old;
            }
            const nextSignature = computeSignature(tr.doc);
            if (nextSignature === old.signature) {
              return {
                signature: old.signature,
                decorations: old.decorations.map(tr.mapping, tr.doc),
              };
            }
            return {
              signature: nextSignature,
              decorations: buildDecorations(tr.doc),
            };
          },
        },
        props: {
          decorations: (state) => interactiveBlocksKey.getState(state)?.decorations,
        },
      }),
  );
}

const wikilinksKey = new PluginKey("souris-github-wikilinks");
const WIKILINK_REGEX = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g;

function buildWikilinkDecorations(doc: Parameters<typeof DecorationSet.create>[0]) {
  if (!doc.textContent.includes("[[")) {
    return DecorationSet.empty;
  }
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name === "code_block") {
      return false;
    }
    if (!node.isText || !node.text) {
      return;
    }
    const hasInlineCode = node.marks.some(
      (mark) => mark.type.name === "inlineCode",
    );
    if (hasInlineCode) {
      return;
    }

    WIKILINK_REGEX.lastIndex = 0;
    let match = WIKILINK_REGEX.exec(node.text);
    while (match) {
      const target = match[1]?.trim();
      if (target) {
        const start = pos + match.index;
        const end = start + match[0].length;
        decorations.push(
          Decoration.inline(start, end, {
            "data-wikilink-target": target,
            title: target,
          }),
        );
      }
      match = WIKILINK_REGEX.exec(node.text);
    }
  });

  return DecorationSet.create(doc, decorations);
}

export const githubWikilinksPlugin = $prose(
  () =>
    new Plugin({
      key: wikilinksKey,
      state: {
        init: (_config, state) => buildWikilinkDecorations(state.doc),
        apply: (tr, old) => {
          if (!tr.docChanged) {
            return old;
          }
          if (!tr.doc.textContent.includes("[[")) {
            return old === DecorationSet.empty ? old : DecorationSet.empty;
          }
          return buildWikilinkDecorations(tr.doc);
        },
      },
      props: {
        decorations: (state) => wikilinksKey.getState(state),
      },
    }),
);
