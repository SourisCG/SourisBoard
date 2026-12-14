import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, LoaderCircle, Star, Tag } from "lucide-react";
import type { NoteSummary, TagCount } from "@/features/notes/api/notes";
import { noteErrorKey, notesApi } from "@/features/notes/api/notes";
import type { VaultSummary } from "@/shared/lib/tauri";
import { Button } from "@/shared/ui/Button";
import { cx } from "@/shared/lib/cx";
import styles from "@/features/collections/Collections.module.css";

export type CollectionSection = "favorites" | "tags";

export interface CollectionsProps {
  vault: VaultSummary;
  section: CollectionSection;
  onOpenNote: (path: string, title: string) => void;
}

export function Collections({ vault, section, onOpenNote }: CollectionsProps) {
  return section === "favorites" ? (
    <FavoritesCollection vault={vault} onOpenNote={onOpenNote} />
  ) : (
    <TagsCollection vault={vault} onOpenNote={onOpenNote} />
  );
}

interface CollectionViewProps {
  vault: VaultSummary;
  onOpenNote: (path: string, title: string) => void;
}

function FavoritesCollection({ vault, onOpenNote }: CollectionViewProps) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [favoritePaths, setFavoritePaths] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [togglePaths, setTogglePaths] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorKey(null);
    try {
      const [favorites, allNotes] = await Promise.all([
        notesApi.listFavorites(),
        notesApi.listNotes(),
      ]);
      setFavoritePaths(favorites);
      setNotes(allNotes);
    } catch (cause) {
      setErrorKey(noteErrorKey(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, vault.id]);

  const removeFavorite = useCallback(
    async (path: string) => {
      setTogglePaths((current) => [...current, path]);
      setFavoritePaths((current) => current.filter((item) => item !== path));
      try {
        await notesApi.toggleFavorite(path);
      } catch {
        await load();
      } finally {
        setTogglePaths((current) => current.filter((item) => item !== path));
      }
    },
    [load],
  );

  const favoriteNotes = notes.filter((note) => favoritePaths.includes(note.path));

  return (
    <main className={styles.page} aria-labelledby="collection-title">
      <header className={styles.header}>
        <span className={styles.icon} aria-hidden="true">
          <Star />
        </span>
        <div>
          <h1 id="collection-title" className={styles.title}>
            {t("favorites.title")}
          </h1>
          <p className={styles.subtitle}>{t("favorites.subtitle")}</p>
        </div>
      </header>

      {loading ? (
        <div className={styles.feedback} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          <span>{t("favorites.loading")}</span>
        </div>
      ) : errorKey ? (
        <div className={cx(styles.feedback, styles.error)} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : favoriteNotes.length === 0 ? (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>{t("favorites.emptyTitle")}</h2>
          <p className={styles.emptyBody}>{t("favorites.emptyBody")}</p>
        </div>
      ) : (
        <ul className={styles.list} aria-label={t("favorites.listLabel")}>
          {favoriteNotes.map((note) => (
            <li key={note.path} className={styles.item}>
              <button
                type="button"
                className={styles.itemButton}
                aria-label={t("notes.openNoteNamed", { title: note.title })}
                title={note.path}
                onClick={() => onOpenNote(note.path, note.title)}
              >
                <span className={styles.itemTitle}>{note.title}</span>
                <span className={styles.itemPath}>{note.path}</span>
              </button>
              <button
                type="button"
                className={styles.favoriteButton}
                aria-label={t("notes.favoriteRemove", { title: note.title })}
                aria-pressed="true"
                disabled={togglePaths.includes(note.path)}
                onClick={() => void removeFavorite(note.path)}
              >
                <Star aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function TagsCollection({ vault, onOpenNote }: CollectionViewProps) {
  const { t } = useTranslation();
  const [tags, setTags] = useState<TagCount[]>([]);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tagNotes, setTagNotes] = useState<NoteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesErrorKey, setNotesErrorKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorKey(null);
    try {
      const list = await notesApi.getTags();
      setTags(list);
    } catch (cause) {
      setErrorKey(noteErrorKey(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, vault.id]);

  useEffect(() => {
    if (!selectedTag) {
      setTagNotes([]);
      return;
    }
    let cancelled = false;
    setNotesLoading(true);
    setNotesErrorKey(null);
    void notesApi
      .listNotesByTag(selectedTag)
      .then((list) => {
        if (!cancelled) {
          setTagNotes(list);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setNotesErrorKey(noteErrorKey(cause));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setNotesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTag]);

  return (
    <main className={styles.page} aria-labelledby="collection-title">
      <header className={styles.header}>
        <span className={styles.icon} aria-hidden="true">
          <Tag />
        </span>
        <div>
          <h1 id="collection-title" className={styles.title}>
            {t("tags.title")}
          </h1>
          <p className={styles.subtitle}>{t("tags.subtitle")}</p>
        </div>
      </header>

      {loading ? (
        <div className={styles.feedback} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          <span>{t("tags.loading")}</span>
        </div>
      ) : errorKey ? (
        <div className={cx(styles.feedback, styles.error)} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t(`errors.${errorKey}`)}</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : tags.length === 0 ? (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>{t("tags.emptyTitle")}</h2>
          <p className={styles.emptyBody}>{t("tags.emptyBody")}</p>
        </div>
      ) : (
        <div className={styles.tagLayout}>
          <ul className={styles.tagList} aria-label={t("tags.listLabel")}>
            {tags.map((tag) => (
              <li key={tag.tag}>
                <button
                  type="button"
                  className={cx(
                    styles.tagButton,
                    selectedTag === tag.tag && styles.tagActive,
                  )}
                  aria-pressed={selectedTag === tag.tag}
                  aria-label={t("notes.tagCountLabel", {
                    tag: tag.tag,
                    count: tag.count,
                  })}
                  onClick={() => setSelectedTag(tag.tag)}
                >
                  <span className={styles.tagName}>{tag.tag}</span>
                  <span className={styles.tagCount}>{tag.count}</span>
                </button>
              </li>
            ))}
          </ul>

          {selectedTag ? (
            <section className={styles.tagNotes} aria-label={selectedTag}>
              {notesLoading ? (
                <div className={styles.feedback} role="status">
                  <LoaderCircle className={styles.spinner} aria-hidden="true" />
                  <span>{t("tags.notesLoading")}</span>
                </div>
              ) : notesErrorKey ? (
                <div className={cx(styles.feedback, styles.error)} role="alert">
                  <AlertTriangle aria-hidden="true" />
                  <span>{t(`errors.${notesErrorKey}`)}</span>
                </div>
              ) : tagNotes.length === 0 ? (
                <p className={styles.emptyBody}>{t("tags.notesEmpty")}</p>
              ) : (
                <ul
                  className={styles.list}
                  aria-label={t("tags.notesListLabel", { tag: selectedTag })}
                >
                  {tagNotes.map((note) => (
                    <li key={note.path} className={styles.item}>
                      <button
                        type="button"
                        className={styles.itemButton}
                        aria-label={t("notes.openNoteNamed", { title: note.title })}
                        title={note.path}
                        onClick={() => onOpenNote(note.path, note.title)}
                      >
                        <span className={styles.itemTitle}>{note.title}</span>
                        <span className={styles.itemPath}>{note.path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>
      )}
    </main>
  );
}
