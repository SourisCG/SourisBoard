import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Bold,
  Code2,
  Heading2,
  Italic,
  Link2,
  ListChecks,
  LoaderCircle,
  PenTool,
  Tag,
} from "lucide-react";
import type { Crepe as CrepeInstance } from "@milkdown/crepe";
import type { Editor } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import {
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  wrapInHeadingCommand,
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
import { cx } from "@/shared/lib/cx";
import styles from "@/features/notes/NoteEditor.module.css";

type EditorStatus = "loading" | "ready" | "error";

interface AutocompleteState {
  kind: "wikilink" | "tag";
  from: number;
  to: number;
  query: string;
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
  onInsertDrawing?: () => void;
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
  onInsertDrawing,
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
                return;
              }
              const from = selection.from;
              const doc = selection.$from?.doc;
              if (!doc) {
                setAutocomplete(null);
                return;
              }
              const before = doc.textBetween(0, from);
              if (before.endsWith("[[")) {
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
                const query = tagMatch[2] ?? "";
                setAutocomplete({
                  kind: "tag",
                  from: from - query.length - 1,
                  to: from,
                  query,
                });
                return;
              }
              setAutocomplete(null);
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
    editor.action(action);
  }, []);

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

  return (
    <div className={styles.wrapper} role="group" aria-label={label}>
      {showToolbar ? (
        <div className={styles.toolbar} role="toolbar" aria-label={t("notes.formatToolbar")}>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatBold")}
            title={t("notes.formatBold")}
            onClick={() => runCommand(callCommand(toggleStrongCommand.key))}
          >
            <Bold aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatItalic")}
            title={t("notes.formatItalic")}
            onClick={() => runCommand(callCommand(toggleEmphasisCommand.key))}
          >
            <Italic aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatHeading")}
            title={t("notes.formatHeading")}
            onClick={() => runCommand(callCommand(wrapInHeadingCommand.key, 2))}
          >
            <Heading2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatTaskList")}
            title={t("notes.formatTaskList")}
            onClick={() => runCommand(callCommand(toggleTaskListCommand.key))}
          >
            <ListChecks aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatCode")}
            title={t("notes.formatCode")}
            onClick={() => runCommand(callCommand(toggleInlineCodeCommand.key))}
          >
            <Code2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatWikilink")}
            title={t("notes.formatWikilink")}
            onClick={() => insertSnippet("[[")}
          >
            <Link2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.toolButton}
            aria-label={t("notes.formatTag")}
            title={t("notes.formatTag")}
            onClick={() => insertSnippet("#")}
          >
            <Tag aria-hidden="true" />
          </button>
          {onInsertDrawing ? (
            <button
              type="button"
              className={styles.toolButton}
              aria-label={t("notes.insertDrawing")}
              title={t("notes.insertDrawing")}
              onClick={onInsertDrawing}
            >
              <PenTool aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.editorArea}>
        <div ref={rootRef} className={styles.canvas} />
        {suggestionList.length > 0 ? (
          <ul className={styles.autocomplete} aria-label={t("notes.autocompleteLabel")}>
            {suggestionList.map((suggestion) => (
              <li key={`${suggestion.kind}:${suggestion.label}`}>
                <button
                  type="button"
                  className={styles.autocompleteItem}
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
    </div>
  );
}
