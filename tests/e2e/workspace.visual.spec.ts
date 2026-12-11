import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";

type Theme = "light" | "dark";

interface MockNote {
  path: string;
  title: string;
  mtime: number;
  content: string;
}

interface MockFile {
  path: string;
  title: string;
  mtime: number;
  content: string;
}

interface MockData {
  vault: {
    id: string;
    name: string;
    path: string;
    lastOpenedAt: string;
  };
  defaultPath: string;
  notes: MockNote[];
  folders: string[];
  tags: Array<{ tag: string; count: number }>;
  favorites: string[];
  drawings: MockFile[];
  canvases: MockFile[];
  graph: {
    nodes: Array<{ id: string; path: string; title: string }>;
    edges: Array<{ source: string; target: string }>;
  };
}

function excalidrawScene(
  elements: Array<Record<string, unknown>>,
): string {
  return JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "https://excalidraw.com",
    elements,
    appState: { gridSize: null, viewBackgroundColor: "#ffffff" },
    files: {},
  });
}

function rectangle(
  id: string,
  x: number,
  y: number,
  backgroundColor: string,
): Record<string, unknown> {
  return {
    id,
    type: "rectangle",
    x,
    y,
    width: 260,
    height: 140,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor,
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 3 },
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: [],
    updated: 1,
    link: null,
    locked: false,
  };
}

const NOTE_PRODUCT = [
  "# Product Overview",
  "",
  "A local-first product workspace where notes, drawings, and canvases stay",
  "connected without leaving the vault.",
  "",
  "## Goals",
  "",
  "- Keep writing and sketching in one place",
  "- Link ideas with [[Work Spec]] and [[Ideas]]",
  "- Never lose work to the network",
  "",
  "## References",
  "",
  "The flow below is shared with the rest of the team.",
  "",
  "```excalidraw",
  "drawings/flow.excalidraw",
  "```",
  "",
  "#product #overview",
].join("\n");

const NOTE_WORK_SPEC = [
  "# Work Spec",
  "",
  "## Scope",
  "",
  "Ship the workspace shell, the note editor, and the visual audit.",
  "",
  "## Dependencies",
  "",
  "See [[Product Overview]] for the high level goals.",
  "",
  "#product #spec",
].join("\n");

const NOTE_IDEAS = [
  "# Ideas",
  "",
  "## Backlog",
  "",
  "- Command palette for jumping between notes and drawings",
  "- Side-by-side canvas references",
  "",
  "#ideas #overview",
].join("\n");

const DRAWING_FLOW_CONTENT = excalidrawScene([
  rectangle("flow-start", 120, 160, "#a5d8ff"),
  rectangle("flow-end", 460, 160, "#d0bfff"),
]);

const DRAWING_MAP_CONTENT = excalidrawScene([
  rectangle("map-node", 160, 180, "#b2f2bb"),
]);

const CANVAS_CONTENT = JSON.stringify({
  version: 1,
  nodes: [
    {
      id: "node-note",
      type: "note",
      position: { x: 120, y: 150 },
      data: {
        label: "Product Overview",
        title: "Product Overview",
        path: "notes/product-overview.md",
      },
    },
    {
      id: "node-drawing",
      type: "drawing",
      position: { x: 520, y: 150 },
      data: {
        label: "Flow",
        title: "Flow",
        path: "drawings/flow.excalidraw",
      },
    },
  ],
  edges: [{ id: "edge-note-flow", source: "node-note", target: "node-drawing" }],
});

const MOCK: MockData = {
  vault: {
    id: "product-vault",
    name: "Product Vault",
    path: "/home/e2e/Product Vault",
    lastOpenedAt: "2026-01-01T00:00:00.000Z",
  },
  defaultPath: "/home/e2e/Product Vault",
  notes: [
    {
      path: "notes/product-overview.md",
      title: "Product Overview",
      mtime: 1_767_000_000_000,
      content: NOTE_PRODUCT,
    },
    {
      path: "notes/work/specs/work-spec.md",
      title: "Work Spec",
      mtime: 1_766_900_000_000,
      content: NOTE_WORK_SPEC,
    },
    {
      path: "notes/ideas.md",
      title: "Ideas",
      mtime: 1_766_800_000_000,
      content: NOTE_IDEAS,
    },
  ],
  folders: ["notes/work", "notes/work/specs", "notes/empty-folder"],
  tags: [
    { tag: "product", count: 2 },
    { tag: "overview", count: 2 },
    { tag: "spec", count: 1 },
    { tag: "ideas", count: 1 },
  ],
  favorites: ["notes/product-overview.md", "notes/ideas.md"],
  drawings: [
    {
      path: "drawings/flow.excalidraw",
      title: "Flow",
      mtime: 1_766_700_000_000,
      content: DRAWING_FLOW_CONTENT,
    },
    {
      path: "drawings/system-map.excalidraw",
      title: "System Map",
      mtime: 1_766_600_000_000,
      content: DRAWING_MAP_CONTENT,
    },
  ],
  canvases: [
    {
      path: "canvases/product-map.canvas",
      title: "Product Map",
      mtime: 1_766_500_000_000,
      content: CANVAS_CONTENT,
    },
  ],
  graph: {
    nodes: [
      {
        id: "notes/product-overview.md",
        path: "notes/product-overview.md",
        title: "Product Overview",
      },
      {
        id: "notes/work/specs/work-spec.md",
        path: "notes/work/specs/work-spec.md",
        title: "Work Spec",
      },
      {
        id: "notes/ideas.md",
        path: "notes/ideas.md",
        title: "Ideas",
      },
    ],
    edges: [
      {
        source: "notes/product-overview.md",
        target: "notes/work/specs/work-spec.md",
      },
      { source: "notes/product-overview.md", target: "notes/ideas.md" },
    ],
  },
};

const OUTPUT_DIR = path.resolve(process.cwd(), "test-results", "visual-audit");

async function installTauriMock(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript(
    ({ themeValue, data }: { themeValue: Theme; data: MockData }) => {
      localStorage.setItem("sourisboard.language", "en");
      localStorage.setItem("sourisboard.theme", themeValue);

      const notesByPath = new Map(
        data.notes.map((note) => [note.path, note] as const),
      );
      const drawingsByPath = new Map(
        data.drawings.map((file) => [file.path, file] as const),
      );
      const canvasesByPath = new Map(
        data.canvases.map((file) => [file.path, file] as const),
      );

      function summarize(file: MockFile): {
        path: string;
        title: string;
        mtime: number;
      } {
        return { path: file.path, title: file.title, mtime: file.mtime };
      }

      function extractDrawingReferences(markdown: string): string[] {
        const lines = markdown.split(/\r?\n/);
        const references: string[] = [];
        for (let index = 0; index < lines.length; index += 1) {
          const opener = (lines[index] ?? "").trim().toLowerCase();
          if (opener !== "```excalidraw") {
            continue;
          }
          for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
            const line = (lines[cursor] ?? "").trim();
            if (!line) {
              continue;
            }
            if (line.startsWith("```")) {
              break;
            }
            references.push(line.replace(/^\.?\//, "").replace(/^\/+/, ""));
            break;
          }
        }
        return references;
      }

      function analyzeMarkdown(markdown: string): {
        outline: Array<{ id: string; text: string; level: number }>;
        wordCount: number;
        drawingReferences: string[];
      } {
        const outline: Array<{ id: string; text: string; level: number }> = [];
        for (const rawLine of markdown.split(/\r?\n/)) {
          const match = /^(#{1,6})\s+(.*)$/.exec(rawLine.trim());
          if (!match) {
            continue;
          }
          const hashes = match[1] ?? "";
          const text = (match[2] ?? "").trim();
          outline.push({
            id: `heading-${outline.length}`,
            text,
            level: hashes.length,
          });
        }
        return {
          outline,
          wordCount: markdown.split(/\s+/).filter(Boolean).length,
          drawingReferences: extractDrawingReferences(markdown),
        };
      }

      const callbacks = new Map<number, (value: unknown) => unknown>();
      let nextCallbackId = 1;

      const transformCallback = (
        callback: (value: unknown) => unknown,
        once = false,
      ): number => {
        const id = nextCallbackId;
        nextCallbackId += 1;
        callbacks.set(id, (value) => {
          if (once) {
            callbacks.delete(id);
          }
          return callback?.(value);
        });
        return id;
      };

      const unregisterCallback = (id: number): void => {
        callbacks.delete(id);
      };

      const runCallback = (id: number, value: unknown): void => {
        callbacks.get(id)?.(value);
      };

      const invoke = async (
        command: string,
        args: Record<string, unknown> = {},
      ): Promise<unknown> => {
        const payload = args ?? {};

        switch (command) {
          case "get_active_vault":
            return data.vault;
          case "list_vaults":
            return [data.vault];
          case "get_default_vault_path":
            return data.defaultPath;
          case "list_notes":
            return data.notes.map((note) =>
              summarize({
                path: note.path,
                title: note.title,
                mtime: note.mtime,
                content: note.content,
              }),
            );
          case "list_note_folders":
            return data.folders;
          case "get_tags":
            return data.tags;
          case "list_favorites":
            return data.favorites;
          case "list_drawings":
            return data.drawings.map(summarize);
          case "list_canvases":
            return data.canvases.map(summarize);
          case "list_notes_by_tag": {
            const tag = String(payload.tag ?? "").toLowerCase();
            return data.notes
              .filter((note) =>
                note.content.toLowerCase().includes(`#${tag}`),
              )
              .map((note) =>
                summarize({
                  path: note.path,
                  title: note.title,
                  mtime: note.mtime,
                  content: note.content,
                }),
              );
          }
          case "search_notes": {
            const query = String(payload.query ?? "").toLowerCase();
            return data.notes
              .filter(
                (note) =>
                  note.title.toLowerCase().includes(query) ||
                  note.content.toLowerCase().includes(query),
              )
              .map((note) => ({
                path: note.path,
                title: note.title,
                snippet: note.content.slice(0, 160),
              }));
          }
          case "read_note": {
            const note = notesByPath.get(String(payload.path ?? ""));
            return note
              ? {
                  path: note.path,
                  title: note.title,
                  content: note.content,
                  hash: `hash-${note.path}`,
                  mtime: note.mtime,
                }
              : {
                  path: String(payload.path ?? ""),
                  title: "Untitled",
                  content: "",
                  hash: "hash-empty",
                  mtime: Date.now(),
                };
          }
          case "read_drawing": {
            const file = drawingsByPath.get(String(payload.path ?? ""));
            return file
              ? {
                  path: file.path,
                  title: file.title,
                  content: file.content,
                  mtime: file.mtime,
                }
              : {
                  path: String(payload.path ?? ""),
                  title: "Untitled",
                  content: "",
                  mtime: Date.now(),
                };
          }
          case "read_canvas": {
            const file = canvasesByPath.get(String(payload.path ?? ""));
            return file
              ? {
                  path: file.path,
                  title: file.title,
                  content: file.content,
                  mtime: file.mtime,
                }
              : {
                  path: String(payload.path ?? ""),
                  title: "Untitled",
                  content: "",
                  mtime: Date.now(),
                };
          }
          case "get_backlinks":
            return [];
          case "analyze_note":
            return analyzeMarkdown(String(payload.markdown ?? ""));
          case "parse_drawing_references":
            return extractDrawingReferences(String(payload.markdown ?? ""));
          case "append_drawing_reference":
            return `${String(payload.markdown ?? "").trimEnd()}\n\n\`\`\`excalidraw\n${String(
              payload.path ?? "",
            )}\n\`\`\`\n`;
          case "parse_drawing_scene": {
            try {
              const parsed = JSON.parse(String(payload.content ?? ""));
              return { initialData: parsed, extras: {} };
            } catch {
              return null;
            }
          }
          case "merge_drawing_scene_extras":
            return String(payload.serialized ?? "");
          case "parse_canvas_scene": {
            try {
              return JSON.parse(String(payload.content ?? ""));
            } catch {
              return null;
            }
          }
          case "serialize_canvas_scene":
            return JSON.stringify({
              version: 1,
              nodes: payload.nodes ?? [],
              edges: payload.edges ?? [],
            });
          case "save_note":
            return {
              hash: `hash-${String(payload.path ?? "")}-${Date.now()}`,
              mtime: Date.now(),
            };
          case "save_drawing":
          case "save_canvas":
            return { mtime: Date.now() };
          case "toggle_favorite":
            return true;
          case "get_graph":
            return data.graph;
          case "get_graph_layout": {
            const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
            return nodes.map((node, index) => {
              const record = node as { id?: unknown };
              return {
                id: typeof record.id === "string" ? record.id : `node-${index}`,
                x: 260 + index * 190,
                y: 300 - index * 70,
              };
            });
          }
          case "get_app_settings":
            return { baseUrl: null, identity: null };
          case "drive_status":
            return { connected: false, syncing: false, error: null };
          case "plugin:event|listen":
            return payload.handler;
          case "plugin:event|unlisten":
            return null;
          case "plugin:window|is_maximized":
            return false;
          case "plugin:window|is_minimized":
            return false;
          case "plugin:window|is_visible":
            return true;
          default:
            return null;
        }
      };

      const tauriWindow = window as unknown as {
        __TAURI_INTERNALS__?: Record<string, unknown>;
        __TAURI_EVENT_PLUGIN_INTERNALS__?: Record<string, unknown>;
      };

      tauriWindow.__TAURI_INTERNALS__ = {
        invoke,
        transformCallback,
        unregisterCallback,
        runCallback,
        callbacks,
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { windowLabel: "main", label: "main" },
        },
      };
      tauriWindow.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: () => undefined,
      };
    },
    { themeValue: theme, data: MOCK },
  );
}

async function bootWorkspace(
  page: Page,
  theme: Theme,
  viewport: { width: number; height: number } = { width: 1440, height: 900 },
): Promise<void> {
  await page.setViewportSize(viewport);
  await installTauriMock(page, theme);
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(
    page.getByRole("navigation", { name: "SourisBoard" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Show note list" }),
  ).toBeVisible();
}

async function goToSection(
  page: Page,
  section: "Notes" | "Drawings" | "Canvases" | "Graph" | "Favorites" | "Tags",
): Promise<void> {
  await page
    .getByRole("navigation", { name: "SourisBoard" })
    .getByRole("button", { name: section, exact: true })
    .click();
}

async function openNote(page: Page, title: string): Promise<void> {
  const noteButton = page.getByRole("button", {
    name: `Open note \u201c${title}\u201d`,
  });
  const listToggle = page.getByRole("button", { name: "Show note list" });

  if (!(await noteButton.isVisible())) {
    await listToggle.click();
    await expect(noteButton).toBeVisible();
  }

  await noteButton.click();
  await expect(
    page.locator('[contenteditable="true"][aria-label="Note editor"]'),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(200);

  if ((await listToggle.getAttribute("aria-pressed")) === "true") {
    await listToggle.click();
    await expect(
      page.getByRole("complementary", { name: "Notes" }),
    ).toBeHidden();
  }
}

async function screenshot(page: Page, name: string): Promise<void> {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(OUTPUT_DIR, name),
    animations: "disabled",
  });
}

test.describe("workspace visual audit", () => {
  test("notes, drawings, and canvas do not render a redundant vault topbar", async ({
    page,
  }) => {
    await bootWorkspace(page, "light");

    const redundantTopbar = page.locator('[class*="topbar"]', {
      hasText: "Git-friendly",
    });
    await expect(redundantTopbar).toHaveCount(0);

    await goToSection(page, "Drawings");
    await expect(
      page.getByRole("complementary", { name: "Drawings" }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Show drawing list" }),
    ).toBeVisible();
    await expect(
      page.locator('[class*="topbar"]', { hasText: "Git-friendly" }),
    ).toHaveCount(0);

    await goToSection(page, "Canvases");
    await expect(
      page.getByRole("complementary", { name: "Canvases" }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Show canvas list" }),
    ).toBeVisible();
    await expect(
      page.locator('[class*="topbar"]', { hasText: "Git-friendly" }),
    ).toHaveCount(0);
  });

  test("the notes list collapses from the desktop header toggle", async ({
    page,
  }) => {
    await bootWorkspace(page, "light");

    const listToggle = page.getByRole("button", { name: "Show note list" });
    const listPanel = page.getByRole("complementary", { name: "Notes" });

    await expect(listToggle).toBeVisible();
    await expect(listPanel).toBeHidden();

    await listToggle.click();
    await expect(listPanel).toBeVisible();

    await listToggle.click();
    await expect(listPanel).toBeHidden();
  });

  test("Ctrl+\\ hides the sidebar to zero width and restores it", async ({
    page,
  }) => {
    await bootWorkspace(page, "light");

    const sidebarWidth = (): Promise<number> =>
      page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="SourisBoard"]');
        const aside = nav?.closest("aside");
        return aside ? aside.getBoundingClientRect().width : 0;
      });

    await expect
      .poll(sidebarWidth)
      .toBeGreaterThan(0);

    await page.keyboard.press("Control+Backslash");
    await expect
      .poll(sidebarWidth)
      .toBe(0);

    await page.keyboard.press("Control+Backslash");
    await expect
      .poll(sidebarWidth)
      .toBeGreaterThan(0);
  });

  test("no horizontal overflow at 1440x900 or 960x720", async ({ page }) => {
    await installTauriMock(page, "light");

    const viewports = [
      { label: "1440x900", width: 1440, height: 900 },
      { label: "960x720", width: 960, height: 720 },
    ];

    for (const viewport of viewports) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto("/");
      await expect(
        page.getByRole("navigation", { name: "SourisBoard" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Show note list" }),
      ).toBeVisible();
      await openNote(page, "Product Overview");

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));

      expect(
        metrics.scrollWidth,
        `horizontal overflow at ${viewport.label}: ${metrics.scrollWidth}px > ${metrics.innerWidth}px`,
      ).toBeLessThanOrEqual(metrics.innerWidth);
    }
  });

  test("captures light theme visual audit screenshots", async ({ page }) => {
    await bootWorkspace(page, "light");

    await openNote(page, "Product Overview");
    await screenshot(page, "notes-light.png");

    await goToSection(page, "Drawings");
    await page.getByRole("button", { name: "Show drawing list" }).click();
    await expect(
      page.getByRole("complementary", { name: "Drawings" }),
    ).toBeVisible();
    await page
      .getByRole("complementary", { name: "Drawings" })
      .getByRole("button", { name: /Flow/ })
      .click();
    await expect(page.locator(".excalidraw")).toBeVisible({
      timeout: 20_000,
    });
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Show drawing list" }).click();
    await expect(
      page.getByRole("complementary", { name: "Drawings" }),
    ).toBeHidden();
    await screenshot(page, "drawings-light.png");

    await goToSection(page, "Favorites");
    await expect(
      page.getByRole("heading", { name: "Favorites" }),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Favorite notes" }),
    ).toBeVisible();
    await screenshot(page, "collections-light.png");
  });

  test("captures dark theme visual audit screenshots", async ({ page }) => {
    await bootWorkspace(page, "dark");

    await openNote(page, "Product Overview");
    await screenshot(page, "notes-dark.png");

    await goToSection(page, "Canvases");
    await page.getByRole("button", { name: "Show canvas list" }).click();
    await expect(
      page.getByRole("complementary", { name: "Canvases" }),
    ).toBeVisible();
    await page
      .getByRole("complementary", { name: "Canvases" })
      .getByRole("button", { name: /Product Map/ })
      .click();
    await expect(page.locator(".react-flow")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator(".react-flow__node")).toHaveCount(2);
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Show canvas list" }).click();
    await expect(
      page.getByRole("complementary", { name: "Canvases" }),
    ).toBeHidden();
    await screenshot(page, "canvas-dark.png");

    await goToSection(page, "Graph");
    const graph = page.locator('svg[aria-label="Notes link graph"]');
    await expect(graph).toBeVisible({ timeout: 20_000 });
    await expect(graph.locator('g[role="button"]')).toHaveCount(3);
    await page.waitForTimeout(300);
    await screenshot(page, "graph-dark.png");
  });

  test("captures the sidebar-hidden visual audit screenshot", async ({
    page,
  }) => {
    await bootWorkspace(page, "light");
    await openNote(page, "Product Overview");

    await page.keyboard.press("Control+Backslash");
    await expect(
      page.getByRole("navigation", { name: "SourisBoard" }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toBeVisible();

    await screenshot(page, "notes-sidebar-hidden.png");
  });
});
