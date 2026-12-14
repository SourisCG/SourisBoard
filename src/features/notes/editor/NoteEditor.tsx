import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  AlertCircle,
  AlertTriangle,
  Bold,
  ChevronDown,
  ChevronRightSquare,
  Clipboard,
  Code2,
  Copy,
  FileText,
  Film,
  Flame,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Info,
  Italic,
  Lightbulb,
  Link,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  LoaderCircle,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Quote,
  Redo2,
  Scissors,
  Sigma,
  SquareCode,
  Strikethrough,
  Table2,
  Tag,
  Undo2,
} from "lucide-react";
import type { Crepe as CrepeInstance } from "@milkdown/crepe";
import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { redoCommand, undoCommand } from "@milkdown/kit/plugin/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import {
  createCodeBlockCommand,
  htmlSchema,
  inlineCodeSchema,
  insertHrCommand,
  liftListItemCommand,
  sinkListItemCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from "@milkdown/kit/preset/commonmark";
import {
  insertTableCommand,
  toggleStrikethroughCommand,
  toggleTaskListCommand,
} from "@milkdown/kit/preset/gfm";
import {
  callCommand,
  insert,
  replaceAll,
  replaceRange,
} from "@milkdown/kit/utils";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/classic.css";
import { resolveVaultAssetUrl, saveVaultAsset } from "@/features/notes/api/assets";
import {
  InsertMediaDialog,
  type InsertMediaMode,
} from "@/features/notes/dialogs/InsertMediaDialog";
import { renderMarkdownCodePreview } from "@/features/notes/markdown/markdownBlockPreviews";
import type { GitHubAlertKind } from "@/features/notes/markdown/markdownGithubPlugins";
import { useTheme } from "@/shared/lib/theme";
import { Button } from "@/shared/ui/Button";
import {
  FloatingContextMenu,
  type ContextMenuItem,
} from "@/shared/ui/ContextMenu";
import { cx } from "@/shared/lib/cx";
import styles from "@/features/notes/editor/NoteEditor.module.css";

type EditorStatus = "loading" | "ready" | "error";

interface PopupCoords {
  top: number;
  left: number;
}

interface AutocompleteState {
  kind: "wikilink" | "tag";
  from: number;
  to: number;
  query: string;
  coords?: PopupCoords | null;
}

interface SlashState {
  from: number;
  to: number;
  query: string;
  coords?: PopupCoords | null;
}

interface SlashCommand {
  id: string;
  label: string;
  icon: JSX.Element;
  run: () => void;
}

interface ActiveFormattingState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  blockStyle: "normal" | "h1" | "h2" | "h3" | "h4";
}

const DEFAULT_FORMATTING: ActiveFormattingState = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  blockStyle: "normal",
};

const MERMAID_TEMPLATE = `\n\`\`\`mermaid\nflowchart TD\n  A[Start] --> B{Decision}\n  B -->|Yes| C[Done]\n  B -->|No| D[Iterate]\n\`\`\`\n`;

const GEOJSON_TEMPLATE = `\n\`\`\`geojson\n{\n  "type": "FeatureCollection",\n  "features": [\n    {\n      "type": "Feature",\n      "properties": { "name": "SourisBoard Hub" },\n      "geometry": { "type": "Point", "coordinates": [-99.1332, 19.4326] }\n    }\n  ]\n}\n\`\`\`\n`;

const DETAILS_TEMPLATE = `\n<details open>\n<summary>Details</summary>\n\nWrite collapsible content here.\n\n</details>\n`;

const ALERT_TEMPLATES: Record<GitHubAlertKind, string> = {
  note: "\n> [!NOTE]\n> Useful information that users should know.\n",
  tip: "\n> [!TIP]\n> Helpful advice for doing things better.\n",
  important: "\n> [!IMPORTANT]\n> Key information users need to know.\n",
  warning: "\n> [!WARNING]\n> Urgent info that needs immediate user attention.\n",
  caution: "\n> [!CAUTION]\n> Advises about risks or negative outcomes.\n",
};

export interface EditorSuggestions {
  wikilinks?: string[];
  tags?: string[];
}

export interface NoteEditorProps {
  documentKey?: string;
  defaultValue: string;
  label: string;
  onChange: (markdown: string) => void;
  value?: string;
  suggestions?: EditorSuggestions;
  showToolbar?: boolean;
  showWordCount?: boolean;
  wordCount?: number;
  toolbarContainer?: HTMLElement | null;
  pageWidthMode?: "page" | "wide";
  onTogglePageWidth?: () => void;
  onOpenWikilink?: (target: string) => void;
}

function sameFormatting(
  prev: ActiveFormattingState,
  next: ActiveFormattingState,
): boolean {
  return (
    prev.bold === next.bold &&
    prev.italic === next.italic &&
    prev.strike === next.strike &&
    prev.code === next.code &&
    prev.blockStyle === next.blockStyle
  );
}

function sameAutocomplete(
  prev: AutocompleteState | null,
  next: AutocompleteState | null,
): boolean {
  if (prev === next) {
    return true;
  }
  if (!prev || !next) {
    return false;
  }
  return (
    prev.kind === next.kind &&
    prev.from === next.from &&
    prev.to === next.to &&
    prev.query === next.query
  );
}

function sameSlash(prev: SlashState | null, next: SlashState | null): boolean {
  if (prev === next) {
    return true;
  }
  if (!prev || !next) {
    return false;
  }
  return prev.from === next.from && prev.to === next.to && prev.query === next.query;
}

export const NoteEditor = memo(function NoteEditor({
  documentKey,
  defaultValue,
  label,
  onChange,
  value,
  suggestions,
  showToolbar = true,
  showWordCount = true,
  wordCount = 0,
  toolbarContainer,
  pageWidthMode = "page",
  onTogglePageWidth,
  onOpenWikilink,
}: NoteEditorProps) {
  const { t } = useTranslation();
  const { resolved: resolvedTheme } = useTheme();
  const isDarkRef = useRef(resolvedTheme === "dark");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const editorAreaRef = useRef<HTMLDivElement | null>(null);
  const onChangeRef = useRef(onChange);
  const initialValueRef = useRef(defaultValue);
  const placeholderRef = useRef(t("notes.editorPlaceholder"));
  const labelRef = useRef(label);
  const editorRef = useRef<Editor | null>(null);
  const appliedValueRef = useRef(defaultValue);
  const latestMarkdownRef = useRef(defaultValue);
  const lastDocKeyRef = useRef(documentKey);
  const isApplyingExternalValueRef = useRef(false);
  const selectionRafRef = useRef<number | null>(null);
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const [autocomplete, setAutocomplete] = useState<AutocompleteState | null>(
    null,
  );
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [activeSlashIndex, setActiveSlashIndex] = useState(0);
  const [activeAutocompleteIndex, setActiveAutocompleteIndex] = useState(0);
  const [hasSelection, setHasSelection] = useState(false);
  const [formatting, setFormatting] =
    useState<ActiveFormattingState>(DEFAULT_FORMATTING);
  const [mediaDialog, setMediaDialog] = useState<InsertMediaMode | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    isDarkRef.current = resolvedTheme === "dark";
  }, [resolvedTheme]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    placeholderRef.current = t("notes.editorPlaceholder");
  }, [t]);

  useEffect(() => {
    labelRef.current = label;
  }, [label]);

  useEffect(() => {
    let disposed = false;
    let created = false;
    let instance: CrepeInstance | null = null;

    setStatus("loading");

    void (async () => {
      try {
        const root = rootRef.current;
        if (!root) {
          return;
        }
        const { Crepe, CrepeFeature } = await import("@milkdown/crepe");
        if (disposed) {
          return;
        }

        const features: Record<string, boolean> = {
          [CrepeFeature.AI]: false,
          [CrepeFeature.TopBar]: false,
        };
        if (CrepeFeature.Toolbar) {
          features[CrepeFeature.Toolbar] = false;
        }
        const featureConfigs: Record<string, unknown> = {
          [CrepeFeature.Cursor]: {
            virtual: false,
          },
          [CrepeFeature.Placeholder]: {
            text: placeholderRef.current,
          },
        };
        if (CrepeFeature.ImageBlock) {
          featureConfigs[CrepeFeature.ImageBlock] = {
            onUpload: saveVaultAsset,
            proxyDomURL: resolveVaultAssetUrl,
          };
        }
        if (CrepeFeature.CodeMirror) {
          featureConfigs[CrepeFeature.CodeMirror] = {
            renderPreview: (
              language: string,
              content: string,
              applyPreview: (value: null | string | HTMLElement) => void,
            ) =>
              renderMarkdownCodePreview(
                language,
                content,
                isDarkRef.current,
                applyPreview,
              ),
          };
        }

        const crepe = new Crepe({
          root,
          defaultValue: initialValueRef.current,
          features,
          featureConfigs,
        });

        instance = crepe;
        const rawEditor = crepe.editor as
          | {
              use?: (plugin: unknown) => unknown;
              config?: (fn: (ctx: Ctx) => void) => unknown;
            }
          | undefined;
        if (rawEditor && typeof rawEditor.use === "function") {
          if (typeof inlineCodeSchema?.extendSchema === "function") {
            rawEditor.use(
              inlineCodeSchema.extendSchema((prev) => (ctx) => ({
                ...prev(ctx),
                inclusive: true,
              })),
            );
          }
          if (typeof htmlSchema?.node === "function") {
            const {
              createInteractiveCodeBlocksPlugin,
              githubAlertsPlugin,
              githubDetailsPlugins,
              githubHtmlViewPlugin,
              githubMarkdownSerializeConfig,
              githubWikilinksPlugin,
            } = await import("@/features/notes/markdown/markdownGithubPlugins");
            if (typeof rawEditor.config === "function") {
              rawEditor.config(githubMarkdownSerializeConfig);
            }
            rawEditor.use(githubAlertsPlugin);
            rawEditor.use(githubDetailsPlugins);
            rawEditor.use(githubHtmlViewPlugin);
            rawEditor.use(githubWikilinksPlugin);
            rawEditor.use(
              createInteractiveCodeBlocksPlugin(() => isDarkRef.current),
            );
          }
        }

        crepe.on((listener) => {
          listener.markdownUpdated((_ctx, next, previous) => {
            if (isApplyingExternalValueRef.current) {
              return;
            }
            if (next !== previous) {
              latestMarkdownRef.current = next;
              onChangeRef.current(next);
            }
          });

          if (typeof listener.selectionUpdated === "function") {
            listener.selectionUpdated((ctx, selection) => {
              if (selectionRafRef.current !== null) {
                window.cancelAnimationFrame(selectionRafRef.current);
              }
              selectionRafRef.current = window.requestAnimationFrame(() => {
                selectionRafRef.current = null;
                if (disposed) {
                  return;
                }
                const updateAutocomplete = (next: AutocompleteState | null) => {
                  setAutocomplete((prev) => (sameAutocomplete(prev, next) ? prev : next));
                };
                const updateSlash = (next: SlashState | null) => {
                  setSlash((prev) => (sameSlash(prev, next) ? prev : next));
                };
                const updateFormatting = (next: ActiveFormattingState) => {
                  setFormatting((prev) => (sameFormatting(prev, next) ? prev : next));
                };

                if (!selection) {
                  updateAutocomplete(null);
                  updateSlash(null);
                  setHasSelection((prev) => (prev ? false : prev));
                  updateFormatting(DEFAULT_FORMATTING);
                  return;
                }
                const from = selection.from;
                const to = selection.to ?? from;
                const nextHasSelection = from !== to;
                setHasSelection((prev) =>
                  prev === nextHasSelection ? prev : nextHasSelection,
                );

                const parent = selection.$from?.parent;
                let blockStyle: ActiveFormattingState["blockStyle"] = "normal";
                if (parent?.type?.name === "heading") {
                  const level = Number(parent.attrs?.level ?? 0);
                  if (level >= 1 && level <= 4) {
                    blockStyle = `h${level}` as ActiveFormattingState["blockStyle"];
                  }
                }
                const marks = selection.$from?.marks?.() ?? [];
                const markNames = new Set(
                  marks.map((mark: { type?: { name?: string } }) => mark.type?.name),
                );
                updateFormatting({
                  bold: markNames.has("strong"),
                  italic: markNames.has("emphasis"),
                  strike: markNames.has("strike_through"),
                  code: markNames.has("inlineCode"),
                  blockStyle,
                });

                const doc = selection.$from?.doc;
                if (!doc) {
                  updateAutocomplete(null);
                  updateSlash(null);
                  return;
                }

                const parentOffset = selection.$from?.parentOffset;
                const before =
                  parent &&
                  typeof parent.textBetween === "function" &&
                  typeof parentOffset === "number"
                    ? parent.textBetween(0, parentOffset)
                    : doc.textBetween(0, from);
                const after =
                  parent &&
                  typeof parent.textBetween === "function" &&
                  typeof parentOffset === "number"
                    ? parent.textBetween(parentOffset, parent.content.size)
                    : "";

                const resolveCaretCoords = (): PopupCoords | null => {
                  try {
                    const typedCtx = ctx as Ctx | undefined;
                    if (!typedCtx?.isInjected?.(editorViewCtx)) {
                      return null;
                    }
                    const view = typedCtx.get(editorViewCtx);
                    const rect = view.coordsAtPos(from);
                    const areaRect = editorAreaRef.current?.getBoundingClientRect();
                    if (!areaRect) {
                      return null;
                    }
                    const maxLeft = Math.max(0, areaRect.width - 240);
                    return {
                      top: Math.max(4, rect.bottom - areaRect.top + 6),
                      left: Math.min(Math.max(0, rect.left - areaRect.left), maxLeft),
                    };
                  } catch {
                    return null;
                  }
                };

                const wikilinkMatch = /\[\[([^[\]\n]*)$/.exec(before);
                if (wikilinkMatch) {
                  updateSlash(null);
                  if (/^[^[\]\n]*\]\]/.test(after)) {
                    updateAutocomplete(null);
                    return;
                  }
                  const query = wikilinkMatch[1] ?? "";
                  updateAutocomplete({
                    kind: "wikilink",
                    from: from - wikilinkMatch[0].length,
                    to: from,
                    query,
                    coords: resolveCaretCoords(),
                  });
                  setActiveAutocompleteIndex(0);
                  return;
                }
                const tagMatch = /(^|\s)#([\p{L}\p{N}_-]*)$/u.exec(before);
                if (tagMatch) {
                  updateSlash(null);
                  const query = tagMatch[2] ?? "";
                  updateAutocomplete({
                    kind: "tag",
                    from: from - query.length - 1,
                    to: from,
                    query,
                    coords: resolveCaretCoords(),
                  });
                  setActiveAutocompleteIndex(0);
                  return;
                }
                const slashMatch = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(before);
                if (slashMatch) {
                  const query = slashMatch[1] ?? "";
                  updateAutocomplete(null);
                  updateSlash({
                    from: from - query.length - 1,
                    to: from,
                    query,
                    coords: resolveCaretCoords(),
                  });
                  setActiveSlashIndex(0);
                  return;
                }
                updateAutocomplete(null);
                updateSlash(null);
              });
            });
          }
        });

        const editor = await crepe.create();
        if (disposed) {
          await crepe.destroy();
          return;
        }
        editorRef.current = editor ?? null;
        root
          .querySelector<HTMLElement>('[contenteditable="true"]')
          ?.setAttribute("aria-label", labelRef.current);
        created = true;
        setStatus("ready");
      } catch {
        if (!disposed) {
          setStatus("error");
        }
      }
    })();

    return () => {
      disposed = true;
      if (selectionRafRef.current !== null) {
        window.cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = null;
      }
      editorRef.current = null;
      if (instance && created) {
        void instance.destroy().catch(() => undefined);
      }
    };
  }, [attempt]);

  useEffect(() => {
    const docChanged = documentKey !== lastDocKeyRef.current;
    const valueChanged = value !== undefined && value !== appliedValueRef.current;
    if (!docChanged && !valueChanged) {
      return;
    }
    const nextValue = value ?? defaultValue;
    lastDocKeyRef.current = documentKey;
    appliedValueRef.current = nextValue;
    latestMarkdownRef.current = nextValue;
    initialValueRef.current = nextValue;
    if (docChanged) {
      setAutocomplete(null);
      setSlash(null);
      setContextMenu(null);
      setMediaDialog(null);
    }
    const editor = editorRef.current;
    if (!editor) {
      return;
    }
    isApplyingExternalValueRef.current = true;
    try {
      editor.action(replaceAll(nextValue));
    } finally {
      isApplyingExternalValueRef.current = false;
    }
  }, [value, documentKey, defaultValue]);

  const insertSnippet = useCallback((snippet: string, inline = false) => {
    const editor = editorRef.current;
    if (!editor) {
      const next = `${latestMarkdownRef.current}${snippet}`;
      latestMarkdownRef.current = next;
      onChangeRef.current(next);
      return;
    }
    rootRef.current
      ?.querySelector<HTMLElement>('[contenteditable="true"]')
      ?.focus();
    editor.action(inline ? insert(snippet, true) : insert(snippet));
  }, []);

  const insertInlineText = useCallback((text: string) => {
    const editor = editorRef.current;
    if (!editor) {
      const next = `${latestMarkdownRef.current}${text}`;
      latestMarkdownRef.current = next;
      onChangeRef.current(next);
      return;
    }
    rootRef.current
      ?.querySelector<HTMLElement>('[contenteditable="true"]')
      ?.focus();
    editor.action((ctx) => {
      if (ctx?.isInjected?.(editorViewCtx)) {
        const view = ctx.get(editorViewCtx);
        view.dispatch(view.state.tr.insertText(text));
        view.focus();
        return;
      }
      insert(text, true)(ctx);
    });
  }, []);

  const runCommand = useCallback((action: (ctx: Ctx) => unknown) => {
    const editor = editorRef.current;
    if (!editor) {
      return;
    }
    rootRef.current
      ?.querySelector<HTMLElement>('[contenteditable="true"]')
      ?.focus();
    editor.action(action);
  }, []);

  const insertAlert = useCallback(
    (kind: GitHubAlertKind) => {
      insertSnippet(ALERT_TEMPLATES[kind]);
    },
    [insertSnippet],
  );

  const copySelection = useCallback(() => {
    try {
      document.execCommand("copy");
    } catch {
      // The clipboard can be unavailable; the custom menu still stays usable.
    }
  }, []);

  const cutSelection = useCallback(() => {
    try {
      document.execCommand("cut");
    } catch {
      // The clipboard can be unavailable; the custom menu still stays usable.
    }
  }, []);

  const pasteFromClipboard = useCallback(() => {
    const clipboard = navigator.clipboard;
    if (clipboard?.readText) {
      void clipboard
        .readText()
        .then((text) => {
          if (text) {
            insertSnippet(text);
          }
        })
        .catch(() => undefined);
      return;
    }
    try {
      document.execCommand("paste");
    } catch {
      // The clipboard can be unavailable; the custom menu still stays usable.
    }
  }, [insertSnippet]);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({ x: event.clientX, y: event.clientY });
    },
    [],
  );

  const handleCanvasClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!onOpenWikilink) {
        return;
      }
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        return;
      }
      const targetEl = (event.target as Element | null)?.closest?.(
        "[data-wikilink-target]",
      );
      const target = targetEl?.getAttribute("data-wikilink-target")?.trim();
      if (target) {
        event.preventDefault();
        setAutocomplete(null);
        onOpenWikilink(target);
      }
    },
    [onOpenWikilink],
  );

  const contextMenuConfig = contextMenu
    ? {
        label: t("notes.editorMenuLabel"),
        items: [
          {
            id: "copy",
            label: t("common.copy"),
            icon: <Copy aria-hidden="true" />,
            onSelect: copySelection,
          },
          {
            id: "cut",
            label: t("notes.contextCut"),
            icon: <Scissors aria-hidden="true" />,
            onSelect: cutSelection,
          },
          {
            id: "paste",
            label: t("notes.contextPaste"),
            icon: <Clipboard aria-hidden="true" />,
            onSelect: pasteFromClipboard,
          },
          {
            id: "bold",
            label: t("notes.formatBold"),
            icon: <Bold aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(toggleStrongCommand.key)),
          },
          {
            id: "italic",
            label: t("notes.formatItalic"),
            icon: <Italic aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(toggleEmphasisCommand.key)),
          },
          {
            id: "strike",
            label: t("notes.formatStrike"),
            icon: <Strikethrough aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(toggleStrikethroughCommand.key)),
          },
          {
            id: "code",
            label: t("notes.formatCode"),
            icon: <Code2 aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(toggleInlineCodeCommand.key)),
          },
          {
            id: "heading",
            label: t("notes.formatHeading"),
            icon: <Heading2 aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(wrapInHeadingCommand.key, 2)),
          },
          {
            id: "checklist",
            label: t("notes.formatTaskList"),
            icon: <ListChecks aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(toggleTaskListCommand.key)),
          },
          {
            id: "table",
            label: t("notes.insertTable"),
            icon: <Table2 aria-hidden="true" />,
            onSelect: () =>
              runCommand(callCommand(insertTableCommand.key, { row: 3, col: 3 })),
          },
          {
            id: "image",
            label: t("notes.insertImage"),
            icon: <ImagePlus aria-hidden="true" />,
            onSelect: () => setMediaDialog("image"),
          },
          {
            id: "video",
            label: t("notes.insertVideo"),
            icon: <Film aria-hidden="true" />,
            onSelect: () => setMediaDialog("video"),
          },
          {
            id: "alert",
            label: t("notes.alertNote"),
            icon: <Info aria-hidden="true" />,
            onSelect: () => insertAlert("note"),
          },
        ] satisfies ContextMenuItem[],
      }
    : null;

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const words = wordCount;
  const readingMinutes = Math.max(1, Math.ceil(words / 200));
  const suggestionList = useMemo(() => {
    if (!autocomplete) {
      return [];
    }
    const rawQuery = autocomplete.query.trim();
    const query = rawQuery.toLowerCase();
    if (autocomplete.kind === "wikilink") {
      const matches = (suggestions?.wikilinks ?? [])
        .filter((item) => !query || item.toLowerCase().includes(query))
        .map((item) => ({
          kind: "wikilink" as const,
          label: item,
          displayLabel: item,
          insert: `[[${item}]]`,
        }));
      const hasExact = matches.some(
        (item) => item.label.toLowerCase() === query,
      );
      if (rawQuery && !hasExact) {
        matches.push({
          kind: "wikilink" as const,
          label: rawQuery,
          displayLabel: t("notes.wikilinkLinkNew", { title: rawQuery }),
          insert: `[[${rawQuery}]]`,
        });
      }
      return matches;
    }
    return (suggestions?.tags ?? [])
      .filter((tag) => tag.replace(/^#/, "").toLowerCase().includes(query))
      .map((item) => {
        const clean = item.replace(/^#/, "");
        return {
          kind: "tag" as const,
          label: clean,
          displayLabel: `#${clean}`,
          insert: item.startsWith("#") ? item : `#${item}`,
        };
      });
  }, [autocomplete, suggestions, t]);

  const applySuggestion = useCallback(
    (suggestion: { insert: string }) => {
      const editor = editorRef.current;
      if (!editor || !autocomplete) {
        return;
      }
      editor.action((ctx) => {
        if (ctx?.isInjected?.(editorViewCtx)) {
          const view = ctx.get(editorViewCtx);
          view.dispatch(
            view.state.tr.insertText(
              suggestion.insert,
              autocomplete.from,
              autocomplete.to,
            ),
          );
          view.focus();
          return;
        }
        replaceRange(suggestion.insert, {
          from: autocomplete.from,
          to: autocomplete.to,
        })(ctx);
      });
      setAutocomplete(null);
    },
    [autocomplete],
  );

  const slashCommands = useMemo<SlashCommand[]>(
    () => [
      {
        id: "heading-1",
        label: t("notes.slashHeading1"),
        icon: <Heading1 aria-hidden="true" />,
        run: () => runCommand(callCommand(wrapInHeadingCommand.key, 1)),
      },
      {
        id: "heading-2",
        label: t("notes.slashHeading2"),
        icon: <Heading2 aria-hidden="true" />,
        run: () => runCommand(callCommand(wrapInHeadingCommand.key, 2)),
      },
      {
        id: "heading-3",
        label: t("notes.slashHeading3"),
        icon: <Heading3 aria-hidden="true" />,
        run: () => runCommand(callCommand(wrapInHeadingCommand.key, 3)),
      },
      {
        id: "checklist",
        label: t("notes.slashChecklist"),
        icon: <ListChecks aria-hidden="true" />,
        run: () => runCommand(callCommand(toggleTaskListCommand.key)),
      },
      {
        id: "bullet-list",
        label: t("notes.slashBulletList"),
        icon: <List aria-hidden="true" />,
        run: () => runCommand(callCommand(wrapInBulletListCommand.key)),
      },
      {
        id: "ordered-list",
        label: t("notes.slashOrderedList"),
        icon: <ListOrdered aria-hidden="true" />,
        run: () => runCommand(callCommand(wrapInOrderedListCommand.key)),
      },
      {
        id: "table",
        label: t("notes.insertTable"),
        icon: <Table2 aria-hidden="true" />,
        run: () =>
          runCommand(callCommand(insertTableCommand.key, { row: 3, col: 3 })),
      },
      {
        id: "image",
        label: t("notes.insertImage"),
        icon: <ImagePlus aria-hidden="true" />,
        run: () => setMediaDialog("image"),
      },
      {
        id: "video",
        label: t("notes.insertVideo"),
        icon: <Film aria-hidden="true" />,
        run: () => setMediaDialog("video"),
      },
      {
        id: "alert-note",
        label: t("notes.alertNote"),
        icon: <Info aria-hidden="true" />,
        run: () => insertAlert("note"),
      },
      {
        id: "alert-tip",
        label: t("notes.alertTip"),
        icon: <Lightbulb aria-hidden="true" />,
        run: () => insertAlert("tip"),
      },
      {
        id: "alert-warning",
        label: t("notes.alertWarning"),
        icon: <AlertTriangle aria-hidden="true" />,
        run: () => insertAlert("warning"),
      },
      {
        id: "details",
        label: t("notes.insertDetails"),
        icon: <ChevronRightSquare aria-hidden="true" />,
        run: () => insertSnippet(DETAILS_TEMPLATE),
      },
      {
        id: "quote",
        label: t("notes.slashQuote"),
        icon: <Quote aria-hidden="true" />,
        run: () => runCommand(callCommand(wrapInBlockquoteCommand.key)),
      },
      {
        id: "code-block",
        label: t("notes.slashCodeBlock"),
        icon: <SquareCode aria-hidden="true" />,
        run: () => runCommand(callCommand(createCodeBlockCommand.key)),
      },
      {
        id: "mermaid",
        label: t("notes.insertMermaid"),
        icon: <GitBranch aria-hidden="true" />,
        run: () => insertSnippet(MERMAID_TEMPLATE),
      },
      {
        id: "geojson-map",
        label: t("notes.insertMap"),
        icon: <MapIcon aria-hidden="true" />,
        run: () => insertSnippet(GEOJSON_TEMPLATE),
      },
      {
        id: "math-block",
        label: t("notes.insertMathBlock"),
        icon: <Sigma aria-hidden="true" />,
        run: () => insertSnippet("\n$$\nE = mc^2\n$$\n"),
      },
      {
        id: "divider",
        label: t("notes.slashDivider"),
        icon: <Minus aria-hidden="true" />,
        run: () => runCommand(callCommand(insertHrCommand.key)),
      },
    ],
    [insertAlert, insertSnippet, runCommand, t],
  );

  const applySlashCommand = useCallback(
    (command: SlashCommand) => {
      const editor = editorRef.current;
      if (editor && slash) {
        editor.action(replaceRange("", { from: slash.from, to: slash.to }));
      }
      command.run();
      setSlash(null);
      setAutocomplete(null);
    },
    [slash],
  );

  const handleSlashKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!slash) {
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveSlashIndex((index) =>
          slashCommands.length === 0 ? 0 : (index + 1) % slashCommands.length,
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveSlashIndex((index) =>
          slashCommands.length === 0
            ? 0
            : (index - 1 + slashCommands.length) % slashCommands.length,
        );
      } else if (event.key === "Enter") {
        event.preventDefault();
        const command = slashCommands[activeSlashIndex];
        if (command) {
          applySlashCommand(command);
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        setSlash(null);
      }
    },
    [activeSlashIndex, applySlashCommand, slash, slashCommands],
  );

  const handleEditorAreaKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (autocomplete) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setAutocomplete(null);
          return;
        }
        if (suggestionList.length > 0) {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            event.stopPropagation();
            setActiveAutocompleteIndex(
              (index) => (index + 1) % suggestionList.length,
            );
            return;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            setActiveAutocompleteIndex(
              (index) =>
                (index - 1 + suggestionList.length) % suggestionList.length,
            );
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            const chosen = suggestionList[activeAutocompleteIndex];
            if (chosen) {
              applySuggestion(chosen);
            }
            return;
          }
        }
      }
      if (slash && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setSlash(null);
        return;
      }

      if (autocomplete || slash || !editorRef.current) {
        return;
      }

      const modifier = event.ctrlKey || event.metaKey;
      const isMoveUp =
        event.altKey &&
        !modifier &&
        !event.shiftKey &&
        event.key === "ArrowUp";
      const isMoveDown =
        event.altKey &&
        !modifier &&
        !event.shiftKey &&
        event.key === "ArrowDown";
      const isDeleteLine =
        modifier &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k";
      const isDuplicateLine =
        modifier &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "d";

      if (!isMoveUp && !isMoveDown && !isDeleteLine && !isDuplicateLine) {
        return;
      }

      try {
        editorRef.current.action((ctx: Ctx) => {
          const view = ctx.get(editorViewCtx);
          const { state } = view;
          const { $from } = state.selection;
          if ($from.depth < 1) {
            return;
          }
          const blockPos = $from.before(1);
          const blockEnd = $from.after(1);
          const blockNode = state.doc.nodeAt(blockPos);
          if (!blockNode) {
            return;
          }
          const index = $from.index(0);
          const offsetInBlock = Math.max(1, state.selection.from - blockPos);

          if (isMoveUp) {
            if (index === 0) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            const prevNode = state.doc.child(index - 1);
            const prevPos = blockPos - prevNode.nodeSize;
            const tr = state.tr.delete(blockPos, blockEnd).insert(prevPos, blockNode);
            const targetPos = Math.min(
              prevPos + offsetInBlock,
              tr.doc.content.size,
            );
            tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
            view.dispatch(tr.scrollIntoView());
            return;
          }

          if (isMoveDown) {
            if (index >= state.doc.childCount - 1) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            const nextNode = state.doc.child(index + 1);
            const nextEnd = blockEnd + nextNode.nodeSize;
            const tr = state.tr.insert(nextEnd, blockNode).delete(blockPos, blockEnd);
            const movedStart = blockPos + nextNode.nodeSize;
            const targetPos = Math.min(
              movedStart + offsetInBlock,
              tr.doc.content.size,
            );
            tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
            view.dispatch(tr.scrollIntoView());
            return;
          }

          if (isDeleteLine) {
            event.preventDefault();
            event.stopPropagation();
            const tr = state.tr;
            if (state.doc.childCount <= 1) {
              const emptyParagraph = state.schema.nodes.paragraph?.create();
              if (!emptyParagraph) {
                return;
              }
              tr.replaceWith(0, state.doc.content.size, emptyParagraph);
              tr.setSelection(TextSelection.near(tr.doc.resolve(1)));
            } else {
              tr.delete(blockPos, blockEnd);
              const nextPos = Math.min(blockPos, tr.doc.content.size);
              tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)));
            }
            view.dispatch(tr.scrollIntoView());
            return;
          }

          if (isDuplicateLine) {
            event.preventDefault();
            event.stopPropagation();
            const copy = blockNode.copy(blockNode.content);
            const tr = state.tr.insert(blockEnd, copy);
            const targetPos = Math.min(
              blockEnd + offsetInBlock,
              tr.doc.content.size,
            );
            tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
            view.dispatch(tr.scrollIntoView());
          }
        });
      } catch {
        // Editor may be tearing down.
      }
    },
    [
      activeAutocompleteIndex,
      applySuggestion,
      autocomplete,
      slash,
      suggestionList,
    ],
  );

  const blockStyleLabel =
    formatting.blockStyle === "h1"
      ? t("notes.slashHeading1")
      : formatting.blockStyle === "h2"
        ? t("notes.formatHeading")
        : formatting.blockStyle === "h3"
          ? t("notes.slashHeading3")
          : formatting.blockStyle === "h4"
            ? t("notes.slashHeading4")
            : t("notes.textNormal");

  const toolbarNode = showToolbar ? (
    <div
      className={cx(styles.toolbar, Boolean(toolbarContainer) && styles.toolbarPinned)}
      role="toolbar"
      aria-label={t("notes.formatToolbar")}
    >
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatUndo")}
        title={t("notes.formatUndo")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(undoCommand.key))}
      >
        <Undo2 aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatRedo")}
        title={t("notes.formatRedo")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(redoCommand.key))}
      >
        <Redo2 aria-hidden="true" />
      </button>
      <span className={styles.toolbarDivider} aria-hidden="true" />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className={styles.toolSelect}
            aria-label={t("notes.textStyleLabel")}
            title={t("notes.textStyleLabel")}
            onMouseDown={(event) => event.preventDefault()}
          >
            <span>{blockStyleLabel}</span>
            <ChevronDown aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={styles.toolbarMenu} sideOffset={4}>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => runCommand(callCommand(turnIntoTextCommand.key))}
            >
              <FileText aria-hidden="true" />
              <span>{t("notes.textNormal")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() =>
                runCommand(callCommand(wrapInHeadingCommand.key, 1))
              }
            >
              <Heading1 aria-hidden="true" />
              <span>{t("notes.slashHeading1")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() =>
                runCommand(callCommand(wrapInHeadingCommand.key, 2))
              }
            >
              <Heading2 aria-hidden="true" />
              <span>{t("notes.slashHeading2")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() =>
                runCommand(callCommand(wrapInHeadingCommand.key, 3))
              }
            >
              <Heading3 aria-hidden="true" />
              <span>{t("notes.slashHeading3")}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <button
        type="button"
        className={cx(
          styles.toolButton,
          formatting.blockStyle === "h1" && styles.toolButtonActive,
        )}
        aria-label={t("notes.slashHeading1")}
        title={t("notes.slashHeading1")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 1))}
      >
        <Heading1 aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(
          styles.toolButton,
          formatting.blockStyle === "h2" && styles.toolButtonActive,
        )}
        aria-label={t("notes.formatHeading")}
        title={t("notes.slashHeading2")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 2))}
      >
        <Heading2 aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(
          styles.toolButton,
          formatting.blockStyle === "h3" && styles.toolButtonActive,
        )}
        aria-label={t("notes.slashHeading3")}
        title={t("notes.slashHeading3")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 3))}
      >
        <Heading3 aria-hidden="true" />
      </button>
      <span className={styles.toolbarDivider} aria-hidden="true" />
      <button
        type="button"
        className={cx(styles.toolButton, formatting.bold && styles.toolButtonActive)}
        aria-label={t("notes.formatBold")}
        aria-pressed={formatting.bold}
        title={t("notes.formatBold")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(toggleStrongCommand.key))}
      >
        <Bold aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(styles.toolButton, formatting.italic && styles.toolButtonActive)}
        aria-label={t("notes.formatItalic")}
        aria-pressed={formatting.italic}
        title={t("notes.formatItalic")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(toggleEmphasisCommand.key))}
      >
        <Italic aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(styles.toolButton, formatting.strike && styles.toolButtonActive)}
        aria-label={t("notes.formatStrike")}
        aria-pressed={formatting.strike}
        title={t("notes.formatStrike")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(toggleStrikethroughCommand.key))}
      >
        <Strikethrough aria-hidden="true" />
      </button>
      <button
        type="button"
        className={cx(styles.toolButton, formatting.code && styles.toolButtonActive)}
        aria-label={t("notes.formatCode")}
        aria-pressed={formatting.code}
        title={t("notes.formatCode")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(toggleInlineCodeCommand.key))}
      >
        <Code2 aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatLink")}
        title={t("notes.formatLink")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => insertSnippet("[link](https://)", true)}
      >
        <Link aria-hidden="true" />
      </button>
      <span className={styles.toolbarDivider} aria-hidden="true" />
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.slashBulletList")}
        title={t("notes.slashBulletList")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(wrapInBulletListCommand.key))}
      >
        <List aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.slashOrderedList")}
        title={t("notes.slashOrderedList")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(wrapInOrderedListCommand.key))}
      >
        <ListOrdered aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatTaskList")}
        title={t("notes.formatTaskList")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(toggleTaskListCommand.key))}
      >
        <ListChecks aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatOutdent")}
        title={t("notes.formatOutdent")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(liftListItemCommand.key))}
      >
        <IndentDecrease aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatIndent")}
        title={t("notes.formatIndent")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(sinkListItemCommand.key))}
      >
        <IndentIncrease aria-hidden="true" />
      </button>
      <span className={styles.toolbarDivider} aria-hidden="true" />
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.insertTable")}
        title={t("notes.insertTable")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() =>
          runCommand(callCommand(insertTableCommand.key, { row: 3, col: 3 }))
        }
      >
        <Table2 aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.insertImage")}
        title={t("notes.insertImage")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setMediaDialog("image")}
      >
        <ImagePlus aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.insertVideo")}
        title={t("notes.insertVideo")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setMediaDialog("video")}
      >
        <Film aria-hidden="true" />
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.insertAlert")}
            title={t("notes.insertAlert")}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Info aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={styles.toolbarMenu} sideOffset={4}>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertAlert("note")}
            >
              <Info aria-hidden="true" />
              <span>{t("notes.alertNote")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertAlert("tip")}
            >
              <Lightbulb aria-hidden="true" />
              <span>{t("notes.alertTip")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertAlert("important")}
            >
              <AlertCircle aria-hidden="true" />
              <span>{t("notes.alertImportant")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertAlert("warning")}
            >
              <AlertTriangle aria-hidden="true" />
              <span>{t("notes.alertWarning")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertAlert("caution")}
            >
              <Flame aria-hidden="true" />
              <span>{t("notes.alertCaution")}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.insertDetails")}
        title={t("notes.insertDetails")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => insertSnippet(DETAILS_TEMPLATE)}
      >
        <ChevronRightSquare aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.slashQuote")}
        title={t("notes.slashQuote")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(wrapInBlockquoteCommand.key))}
      >
        <Quote aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.slashCodeBlock")}
        title={t("notes.slashCodeBlock")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(createCodeBlockCommand.key))}
      >
        <SquareCode aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.slashDivider")}
        title={t("notes.slashDivider")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => runCommand(callCommand(insertHrCommand.key))}
      >
        <Minus aria-hidden="true" />
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className={styles.toolSelect}
            aria-label={t("notes.insertMoreLabel")}
            title={t("notes.insertMoreLabel")}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Plus aria-hidden="true" />
            <span>{t("notes.insertMoreShort")}</span>
            <ChevronDown aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={styles.toolbarMenu} sideOffset={4}>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertSnippet(MERMAID_TEMPLATE)}
            >
              <GitBranch aria-hidden="true" />
              <span>{t("notes.insertMermaid")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertSnippet(GEOJSON_TEMPLATE)}
            >
              <MapIcon aria-hidden="true" />
              <span>{t("notes.insertMap")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertSnippet("\n$$\nE = mc^2\n$$\n")}
            >
              <Sigma aria-hidden="true" />
              <span>{t("notes.insertMathBlock")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertSnippet("[^1]\n\n[^1]: ")}
            >
              <FileText aria-hidden="true" />
              <span>{t("notes.insertFootnote")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertInlineText("[[")}
            >
              <Link2 aria-hidden="true" />
              <span>{t("notes.formatWikilink")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={styles.toolbarMenuItem}
              onSelect={() => insertInlineText("#")}
            >
              <Tag aria-hidden="true" />
              <span>{t("notes.formatTag")}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <span className={styles.toolbarDivider} aria-hidden="true" />
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatWikilink")}
        title={t("notes.formatWikilink")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => insertInlineText("[[")}
      >
        <Link2 aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label={t("notes.formatTag")}
        title={t("notes.formatTag")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => insertInlineText("#")}
      >
        <Tag aria-hidden="true" />
      </button>
      {onTogglePageWidth ? (
        <>
          <span className={styles.toolbarSpacer} />
          <button
            type="button"
            className={cx(
              styles.toolButton,
              pageWidthMode === "wide" && styles.toolButtonActive,
            )}
            aria-label={
              pageWidthMode === "wide"
                ? t("notes.pageWidthStandard")
                : t("notes.pageWidthWide")
            }
            aria-pressed={pageWidthMode === "wide"}
            title={
              pageWidthMode === "wide"
                ? t("notes.pageWidthStandard")
                : t("notes.pageWidthWide")
            }
            onMouseDown={(event) => event.preventDefault()}
            onClick={onTogglePageWidth}
          >
            {pageWidthMode === "wide" ? (
              <Minimize2 aria-hidden="true" />
            ) : (
              <Maximize2 aria-hidden="true" />
            )}
          </button>
        </>
      ) : null}
    </div>
  ) : null;

  return (
    <div className={styles.wrapper} role="group" aria-label={label}>
      {!showToolbar && hasSelection ? (
        <div
          className={styles.floatingToolbar}
          role="toolbar"
          aria-label={t("notes.formatToolbar")}
        >
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatBold")}
            title={t("notes.formatBold")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(toggleStrongCommand.key))}
          >
            <Bold aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatItalic")}
            title={t("notes.formatItalic")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(toggleEmphasisCommand.key))}
          >
            <Italic aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatStrike")}
            title={t("notes.formatStrike")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              runCommand(callCommand(toggleStrikethroughCommand.key))
            }
          >
            <Strikethrough aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatCode")}
            title={t("notes.formatCode")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(toggleInlineCodeCommand.key))}
          >
            <Code2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatHeading")}
            title={t("notes.formatHeading")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 2))}
          >
            <Heading2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatTaskList")}
            title={t("notes.formatTaskList")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(toggleTaskListCommand.key))}
          >
            <ListChecks aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {toolbarContainer && toolbarNode
        ? createPortal(toolbarNode, toolbarContainer)
        : toolbarNode}
      <div
        ref={editorAreaRef}
        className={styles.editorArea}
        onKeyDownCapture={handleEditorAreaKeyDown}
      >
        <div
          ref={rootRef}
          className={styles.canvas}
          onClick={handleCanvasClick}
          onContextMenu={handleContextMenu}
        />
        {slash && slashCommands.length > 0 ? (
          <div
            className={styles.slashMenu}
            style={
              slash.coords
                ? { top: slash.coords.top, left: slash.coords.left, bottom: "auto" }
                : undefined
            }
            role="listbox"
            aria-label={t("notes.slashMenuLabel")}
            onKeyDown={handleSlashKeyDown}
          >
            {slashCommands.map((command, index) => (
              <button
                key={command.id}
                type="button"
                role="option"
                aria-selected={index === activeSlashIndex}
                className={cx(
                  styles.slashItem,
                  index === activeSlashIndex && styles.slashItemActive,
                )}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveSlashIndex(index)}
                onClick={() => applySlashCommand(command)}
              >
                <span className={styles.slashIcon} aria-hidden="true">
                  {command.icon}
                </span>
                <span>{command.label}</span>
              </button>
            ))}
          </div>
        ) : null}
        {autocomplete &&
        (suggestionList.length > 0 || autocomplete.kind === "wikilink") ? (
          <ul
            className={styles.autocomplete}
            style={
              autocomplete.coords
                ? {
                    top: autocomplete.coords.top,
                    left: autocomplete.coords.left,
                    bottom: "auto",
                  }
                : undefined
            }
            aria-label={t("notes.autocompleteLabel")}
          >
            {suggestionList.length > 0 ? (
              suggestionList.map((suggestion, index) => (
                <li key={`${suggestion.kind}:${suggestion.label}:${index}`}>
                  <button
                    type="button"
                    className={cx(
                      styles.autocompleteItem,
                      index === activeAutocompleteIndex &&
                        styles.autocompleteItemActive,
                    )}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveAutocompleteIndex(index)}
                    onClick={() => applySuggestion(suggestion)}
                  >
                    {suggestion.displayLabel}
                  </button>
                </li>
              ))
            ) : (
              <li className={styles.autocompleteEmpty}>
                {t("notes.wikilinkNoOtherNotes")}
              </li>
            )}
          </ul>
        ) : null}
        {status === "loading" ? (
          <div className={styles.overlay} role="status">
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
            <span>{t("notes.editorLoading")}</span>
          </div>
        ) : null}
        {status === "error" ? (
          <div className={styles.overlay} role="alert">
            <AlertTriangle aria-hidden="true" />
            <span>{t("notes.editorError")}</span>
            <Button variant="secondary" size="sm" onClick={retry}>
              {t("common.retry")}
            </Button>
          </div>
        ) : null}
      </div>
      {showWordCount ? (
        <div className={cx(styles.wordCount)} aria-live="off">
          {t("notes.wordCount", { count: words })}
          <span className={styles.wordCountDivider} aria-hidden="true">
            ·
          </span>
          {t("notes.readingTime", { count: readingMinutes })}
        </div>
      ) : null}
      {contextMenu && contextMenuConfig ? (
        <FloatingContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={contextMenuConfig.label}
          items={contextMenuConfig.items}
          onClose={closeContextMenu}
        />
      ) : null}
      {mediaDialog ? (
        <InsertMediaDialog
          open
          mode={mediaDialog}
          onOpenChange={(open) => {
            if (!open) {
              setMediaDialog(null);
            }
          }}
          onInsert={insertSnippet}
        />
      ) : null}
    </div>
  );
});
