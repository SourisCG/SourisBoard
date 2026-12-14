import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Link2,
  ListTree,
  LoaderCircle,
  Tag,
  X,
} from "lucide-react";
import type { Backlink, TagCount } from "@/features/notes/api/notes";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { SnippetText } from "@/shared/ui/SnippetText";
import styles from "@/features/notes/components/NoteSidePanel.module.css";

export interface NoteOutlineItem {
  id: string;
  text: string;
  level: number;
}

export interface NoteSidePanelProps {
  backlinks: Backlink[];
  backlinksLoading: boolean;
  backlinksErrorKey: string | null;
  tags: TagCount[];
  tagsLoading: boolean;
  tagsErrorKey: string | null;
  onOpenNote: (path: string, title: string) => void;
  onRetryBacklinks: () => void;
  onRetryTags: () => void;
  onClose: () => void;
  outline?: NoteOutlineItem[];
  onSelectHeading?: (item: NoteOutlineItem) => void;
}

export function NoteSidePanel({
  backlinks,
  backlinksLoading,
  backlinksErrorKey,
  tags,
  tagsLoading,
  tagsErrorKey,
  onOpenNote,
  onRetryBacklinks,
  onRetryTags,
  onClose,
  outline = [],
  onSelectHeading,
}: NoteSidePanelProps) {
  const { t } = useTranslation();
  const backlinksTitleId = useId();
  const tagsTitleId = useId();
  const outlineTitleId = useId();

  return (
    <aside className={styles.panel} aria-label={t("notes.details")}>
      <div className={styles.header}>
        <h3 className={styles.title}>{t("notes.details")}</h3>
        <IconButton
          label={t("notes.closePanel")}
          icon={<X aria-hidden="true" />}
          size="sm"
          onClick={onClose}
        />
      </div>

      {outline.length > 0 ? (
        <section className={styles.section} aria-labelledby={outlineTitleId}>
          <div className={styles.sectionHeader}>
            <ListTree aria-hidden="true" />
            <h4 id={outlineTitleId} className={styles.sectionTitle}>
              {t("notes.outline")}
            </h4>
            <span className={styles.badge}>{outline.length}</span>
          </div>
          <ul className={styles.list}>
            {outline.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.itemButton}
                  style={{ paddingLeft: `calc(var(--space-3) + ${item.level - 1} * var(--space-3))` }}
                  onClick={() => onSelectHeading?.(item)}
                >
                  <span className={styles.itemTitle}>{item.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className={styles.section} aria-labelledby={backlinksTitleId}>
        <div className={styles.sectionHeader}>
          <Link2 aria-hidden="true" />
          <h4 id={backlinksTitleId} className={styles.sectionTitle}>
            {t("notes.backlinks")}
          </h4>
          <span className={styles.badge}>{backlinks.length}</span>
        </div>
        {backlinksLoading ? (
          <div className={styles.feedback} role="status">
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
            <span>{t("notes.backlinksLoading")}</span>
          </div>
        ) : backlinksErrorKey ? (
          <div className={styles.feedback} role="alert">
            <AlertTriangle aria-hidden="true" />
            <span>{t(`errors.${backlinksErrorKey}`)}</span>
            <Button variant="ghost" size="sm" onClick={onRetryBacklinks}>
              {t("common.retry")}
            </Button>
          </div>
        ) : backlinks.length === 0 ? (
          <p className={styles.empty}>{t("notes.backlinksEmpty")}</p>
        ) : (
          <ul className={styles.list}>
            {backlinks.map((backlink) => (
              <li key={backlink.path}>
                <button
                  type="button"
                  className={styles.itemButton}
                  onClick={() => onOpenNote(backlink.path, backlink.title)}
                  title={backlink.path}
                >
                  <span className={styles.itemTitle}>{backlink.title}</span>
                  <span className={styles.itemPath}>{backlink.path}</span>
                  {backlink.snippet ? (
                    <span className={styles.snippet}>
                      <SnippetText text={backlink.snippet} />
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-labelledby={tagsTitleId}>
        <div className={styles.sectionHeader}>
          <Tag aria-hidden="true" />
          <h4 id={tagsTitleId} className={styles.sectionTitle}>
            {t("notes.tags")}
          </h4>
          <span className={styles.badge}>{tags.length}</span>
        </div>
        {tagsLoading ? (
          <div className={styles.feedback} role="status">
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
            <span>{t("notes.tagsLoading")}</span>
          </div>
        ) : tagsErrorKey ? (
          <div className={styles.feedback} role="alert">
            <AlertTriangle aria-hidden="true" />
            <span>{t(`errors.${tagsErrorKey}`)}</span>
            <Button variant="ghost" size="sm" onClick={onRetryTags}>
              {t("common.retry")}
            </Button>
          </div>
        ) : tags.length === 0 ? (
          <p className={styles.empty}>{t("notes.tagsEmpty")}</p>
        ) : (
          <ul className={styles.tagList}>
            {tags.map((tag) => (
              <li key={tag.tag}>
                <span
                  className={styles.tag}
                  title={t("notes.tagCount", { count: tag.count })}
                  aria-label={t("notes.tagCountLabel", {
                    tag: tag.tag,
                    count: tag.count,
                  })}
                >
                  <span className={styles.tagName}>{tag.tag}</span>
                  <span className={styles.tagCount}>{tag.count}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
