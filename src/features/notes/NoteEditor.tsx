import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Bold,
  Clipboard,
  Code2,
  Copy,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  LoaderCircle,
  Minus,
  Quote,
  Scissors,
  SquareCode,
  Tag,
} from "lucide-react";
import type { Crepe as CrepeInstance } from "@milkdown/crepe";
import type { Editor } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import {
  createCodeBlockCommand,
  inlineCodeSchema,
  insertHrCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from "@milkdown/kit/preset/commonmark";
import { toggleTaskListCommand } from "@milkdown/kit/preset/gfm";
import {
  callCommand,
  insert,
  replaceAll,
  replaceRange,
} from "@milkdown/kit/utils";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/classic.css";
import { Button } from "@/shared/ui/Button";
import {
  FloatingContextMenu,
  type ContextMenuItem,
} from "@/shared/ui/ContextMenu";
import { cx } from "@/shared/lib/cx";
import styles from "@/features/notes/NoteEditor.module.css";

type EditorStatus = "loading" | "ready" | "error";

interface AutocompleteState {
  kind: "wikilink" | "tag";
  from: number;
  to: number;
  query: string;
}

interface SlashState {
  from: number;
  to: number;
  query: string;
}

interface SlashCommand {
  id: string;
  label: string;
  icon: JSX.Element;
  run: () => void;
}

export interface EditorSuggestions {
  wikilinks?: string[];
  tags?: string[];
}

export interface NoteEditorProps {
  defaultValue: string;
  label: string;
  onChange: (markdown: string) => void;
  value?: string;
  suggestions?: EditorSuggestions;
  showToolbar?: boolean;
  showWordCount?: boolean;
  wordCount?: number;
}

export function NoteEditor({
  defaultValue,
  label,
  onChange,
  value,
  suggestions,
  showToolbar = true,
  showWordCount = true,
  wordCount = 0,
}: NoteEditorProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onChangeRef = useRef(onChange);
  const initialValueRef = useRef(defaultValue);
  const placeholderRef = useRef(t("notes.editorPlaceholder"));
  const labelRef = useRef(label);
  const editorRef = useRef<Editor | null>(null);
  const appliedValueRef = useRef(defaultValue);
  const latestMarkdownRef = useRef(defaultValue);
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const [autocomplete, setAutocomplete] = useState<AutocompleteState | null>(
    null,
  );
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [activeSlashIndex, setActiveSlashIndex] = useState(0);
  const [hasSelection, setHasSelection] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);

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

        const crepe = new Crepe({
          root,
          defaultValue: initialValueRef.current,
          features: {
            [CrepeFeature.AI]: false,
            [CrepeFeature.TopBar]: false,
          },
          featureConfigs: {
            [CrepeFeature.Cursor]: {
              virtual: false,
            },
            [CrepeFeature.Placeholder]: {
              text: placeholderRef.current,
            },
          },
        });

        instance = crepe;
        const rawEditor = crepe.editor as { use?: (plugin: unknown) => unknown } | undefined;
        if (
          rawEditor &&
          typeof rawEditor.use === "function" &&
          typeof inlineCodeSchema?.extendSchema === "function"
        ) {
          rawEditor.use(
            inlineCodeSchema.extendSchema((prev) => (ctx) => ({
              ...prev(ctx),
              inclusive: true,
            })),
          );
        }
        crepe.on((listener) => {
          listener.markdownUpdated((_ctx, next, previous) => {
            if (next !== previous) {
              latestMarkdownRef.current = next;
              onChangeRef.current(next);
            }
          });

          if (typeof listener.selectionUpdated === "function") {
            listener.selectionUpdated((_ctx, selection) => {
              if (!selection) {
                setAutocomplete(null);
                setSlash(null);
                setHasSelection(false);
                return;
              }
              const from = selection.from;
              const to = selection.to ?? from;
              setHasSelection(from !== to);
              const doc = selection.$from?.doc;
              if (!doc) {
                setAutocomplete(null);
                setSlash(null);
                return;
              }
              const before = doc.textBetween(0, from);
              if (before.endsWith("[[")) {
                setSlash(null);
                setAutocomplete({
                  kind: "wikilink",
                  from: from - 2,
                  to: from,
                  query: "",
                });
                return;
              }
              const tagMatch = /(^|\s)#([\p{L}\p{N}_-]*)$/u.exec(before);
              if (tagMatch) {
                setSlash(null);
                const query = tagMatch[2] ?? "";
                setAutocomplete({
                  kind: "tag",
                  from: from - query.length - 1,
                  to: from,
                  query,
                });
                return;
              }
              const slashMatch = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(before);
              if (slashMatch) {
                const query = slashMatch[1] ?? "";
                setAutocomplete(null);
                setSlash({
                  from: from - query.length - 1,
                  to: from,
                  query,
                });
                setActiveSlashIndex(0);
                return;
              }
              setAutocomplete(null);
              setSlash(null);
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
      editorRef.current = null;
      if (instance && created) {
        void instance.destroy().catch(() => undefined);
      }
    };
  }, [attempt]);

  useEffect(() => {
    if (value === undefined || value === appliedValueRef.current) {
      return;
    }
    const editor = editorRef.current;
    appliedValueRef.current = value;
    latestMarkdownRef.current = value;
    if (!editor) {
      return;
    }
    editor.action(replaceAll(value));
  }, [value]);

  const insertSnippet = useCallback((snippet: string) => {
    const editor = editorRef.current;
    if (!editor) {
      const next = `${latestMarkdownRef.current}${snippet}`;
      latestMarkdownRef.current = next;
      onChangeRef.current(next);
      return;
    }
    editor.action(insert(snippet));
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
    const query = autocomplete.query.toLowerCase();
    if (autocomplete.kind === "wikilink") {
      return (suggestions?.wikilinks ?? [])
        .filter((item) => !query || item.toLowerCase().includes(query))
        .map((item) => ({
          kind: "wikilink" as const,
          label: item,
          insert: `${item}]]`,
        }));
    }
    return (suggestions?.tags ?? [])
      .filter((tag) => tag.replace(/^#/, "").toLowerCase().includes(query))
      .map((item) => ({
        kind: "tag" as const,
        label: item.replace(/^#/, ""),
        insert: item.startsWith("#") ? item : `#${item}`,
      }));
  }, [autocomplete, suggestions]);

  const applySuggestion = useCallback(
    (suggestion: { insert: string }) => {
      const editor = editorRef.current;
      if (!editor || !autocomplete) {
        return;
      }
      editor.action(
        replaceRange(suggestion.insert, {
          from: autocomplete.from,
          to: autocomplete.to,
        }),
      );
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
        id: "divider",
        label: t("notes.slashDivider"),
        icon: <Minus aria-hidden="true" />,
        run: () => runCommand(callCommand(insertHrCommand.key)),
      },
    ],
    [runCommand, t],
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
      {showToolbar ? (
        <div
          className={styles.toolbar}
          role="toolbar"
          aria-label={t("notes.formatToolbar")}
        >
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.slashHeading1")}
            title={t("notes.slashHeading1")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 1))}
          >
            <Heading1 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatHeading")}
            title={t("notes.slashHeading2")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 2))}
          >
            <Heading2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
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
            aria-label={t("notes.formatCode")}
            title={t("notes.formatCode")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(callCommand(toggleInlineCodeCommand.key))}
          >
            <Code2 aria-hidden="true" />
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
          <span className={styles.toolbarDivider} aria-hidden="true" />
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatWikilink")}
            title={t("notes.formatWikilink")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => insertSnippet("[[")}
          >
            <Link2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatTag")}
            title={t("notes.formatTag")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => insertSnippet("#")}
          >
            <Tag aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <div className={styles.editorArea}>
        <div
          ref={rootRef}
          className={styles.canvas}
          onContextMenu={handleContextMenu}
        />
        {slash && slashCommands.length > 0 ? (
          <div
            className={styles.slashMenu}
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
        {suggestionList.length > 0 ? (
          <ul className={styles.autocomplete} aria-label={t("notes.autocompleteLabel")}>
            {suggestionList.map((suggestion) => (
              <li key={`${suggestion.kind}:${suggestion.label}`}>
                <button
                  type="button"
                  className={styles.autocompleteItem}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applySuggestion(suggestion)}
                >
                  {suggestion.kind === "tag" ? "#" : ""}
                  {suggestion.label}
                </button>
              </li>
            ))}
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
    </div>
  );
}
