import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, FileText, LoaderCircle, Plus, Search, X } from "lucide-react";
import type { NoteSummary, SearchHit } from "@/lib/notes";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import { NoteContextMenu } from "./NoteContextMenu";
import { SnippetText } from "./SnippetText";
import { cx } from "@/lib/cx";
import { useMediaQuery } from "@/lib/useMediaQuery";
import styles from "./NoteListPanel.module.css";

export interface NoteListPanelProps {
  notes: NoteSummary[];
  loading: boolean;
  errorKey: string | null;
  selectedPath: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  searchResults: SearchHit[] | null;
  searchLoading: boolean;
  searchErrorKey: string | null;
  onSelectNote: (path: string, title: string) => void;
  onNewNote: () => void;
  onRetry: () => void;
  onClearSearch: () => void;
  searchInputRef: RefObject<HTMLInputElement>;
  open: boolean;
  onDeleteNote?: (path: string, title: string) => void;
}

export function NoteListPanel({
  notes,
  loading,
  errorKey,
  selectedPath,
  query,
  onQueryChange,
  searchResults,
  searchLoading,
  searchErrorKey,
  onSelectNote,
  onNewNote,
  onRetry,
  onClearSearch,
  searchInputRef,
  open,
  onDeleteNote,
}: NoteListPanelProps) {
  const { t } = useTranslation();
  const trimmedQuery = query.trim();
  const searching = trimmedQuery.length >= 2;
  const isMobile = useMediaQuery("(max-width: 900px)");
  const hiddenOnMobile = isMobile && !open;

  return (
    <aside
      className={cx(styles.panel, open && styles.open)}
      aria-label={t("notes.title")}
      aria-hidden={hiddenOnMobile || undefined}
      {...(hiddenOnMobile ? { inert: "" } : {})}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.title}>{t("notes.title")}</h2>
          <span className={styles.count}>
            {t("notes.noteCount", { count: notes.length })}
          </span>
        </div>
        <IconButton
          label={t("notes.newNote")}
          icon={<Plus aria-hidden="true" />}
          size="sm"
          onClick={onNewNote}
        />
      </div>

      <div className={styles.searchRow}>
        <Search className={styles.searchIcon} aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="search"
          className={styles.searchInput}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClearSearch();
            }
          }}
          placeholder={t("notes.searchPlaceholder")}
          aria-label={t("notes.searchLabel")}
        />
        {query ? (
          <button
            type="button"
            className={styles.clearButton}
            aria-label={t("notes.clearSearch")}
            title={t("notes.clearSearch")}
            onClick={onClearSearch}
          >
            <X aria-hidden="true" />
          </button>
        ) : (
          <kbd className={styles.searchKbd}>{t("notes.searchShortcut")}</kbd>
        )}
      </div>

      <div className={styles.body}>
        {loading ? (
          <div className={styles.feedback} role="status">
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
            <span>{t("notes.loadingNotes")}</span>
          </div>
        ) : errorKey ? (
          <div className={cx(styles.feedback, styles.error)} role="alert">
            <AlertTriangle aria-hidden="true" />
            <span>{t(`errors.${errorKey}`)}</span>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {t("common.retry")}
            </Button>
          </div>
        ) : searching ? (
          <SearchList
            query={trimmedQuery}
            results={searchResults}
            loading={searchLoading}
            errorKey={searchErrorKey}
            selectedPath={selectedPath}
            onSelectNote={onSelectNote}
            onDeleteNote={onDeleteNote}
          />
        ) : notes.length === 0 ? (
          <div className={styles.feedback}>
            <FileText aria-hidden="true" />
            <strong>{t("notes.emptyListTitle")}</strong>
            <span>{t("notes.emptyListBody")}</span>
          </div>
        ) : (
          <ul className={styles.list} aria-label={t("notes.title")}>
            {notes.map((note) => (
              <NoteRow
                key={note.path}
                path={note.path}
                title={note.title}
                selected={note.path === selectedPath}
                onSelectNote={onSelectNote}
                onDeleteNote={onDeleteNote}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

interface SearchListProps {
  query: string;
  results: SearchHit[] | null;
  loading: boolean;
  errorKey: string | null;
  selectedPath: string | null;
  onSelectNote: (path: string, title: string) => void;
  onDeleteNote?: (path: string, title: string) => void;
}

function SearchList({
  query,
  results,
  loading,
  errorKey,
  selectedPath,
  onSelectNote,
  onDeleteNote,
}: SearchListProps) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className={styles.feedback} role="status">
        <LoaderCircle className={styles.spinner} aria-hidden="true" />
        <span>{t("notes.searching")}</span>
      </div>
    );
  }

  if (errorKey) {
    return (
      <div className={cx(styles.feedback, styles.error)} role="alert">
        <AlertTriangle aria-hidden="true" />
        <span>{t(`errors.${errorKey}`)}</span>
      </div>
    );
  }

  if (!results || results.length === 0) {
    return (
      <div className={styles.feedback}>
        <Search aria-hidden="true" />
        <span>{t("notes.searchEmpty", { query })}</span>
      </div>
    );
  }

  return (
    <ul className={styles.list} aria-label={t("notes.searchResults")}>
      {results.map((hit) => (
        <NoteRow
          key={hit.path}
          path={hit.path}
          title={hit.title}
          selected={hit.path === selectedPath}
          snippet={hit.snippet}
          onSelectNote={onSelectNote}
          onDeleteNote={onDeleteNote}
        />
      ))}
    </ul>
  );
}

interface NoteRowProps {
  path: string;
  title: string;
  selected: boolean;
  snippet?: string;
  onSelectNote: (path: string, title: string) => void;
  onDeleteNote?: (path: string, title: string) => void;
}

function NoteRow({
  path,
  title,
  selected,
  snippet,
  onSelectNote,
  onDeleteNote,
}: NoteRowProps) {
  const { t } = useTranslation();
  const openNote = () => onSelectNote(path, title);

  return (
    <li>
      <NoteContextMenu
        path={path}
        title={title}
        onOpen={openNote}
        onDelete={onDeleteNote ? () => onDeleteNote(path, title) : undefined}
      >
        <button
          type="button"
          className={cx(styles.noteButton, selected && styles.selected)}
          aria-current={selected ? "page" : undefined}
          aria-label={t("notes.openNoteNamed", { title })}
          onClick={openNote}
          title={path}
        >
          <span className={styles.noteTitle}>{title}</span>
          <span className={styles.notePath}>{path}</span>
          {snippet ? (
            <span className={styles.snippet}>
              <SnippetText text={snippet} />
            </span>
          ) : null}
        </button>
      </NoteContextMenu>
    </li>
  );
}
