import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { AlertTriangle, ExternalLink, LoaderCircle, Pencil, Plus } from "lucide-react";
import type { FileSummary } from "@/shared/documents/documents";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { cx } from "@/shared/lib/cx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import styles from "@/shared/documents/DocumentListPanel.module.css";

export interface DocumentListPanelProps {
  title: string;
  countLabel: string;
  newLabel: string;
  listLabel: string;
  loadingLabel: string;
  emptyTitle: string;
  emptyBody: string;
  icon: ReactNode;
  items: FileSummary[];
  loading: boolean;
  errorKey: string | null;
  selectedPath: string | null;
  onSelect: (path: string, title: string) => void;
  onNew: () => void;
  onRename?: (item: FileSummary) => void;
  onRetry: () => void;
  open: boolean;
}

export function DocumentListPanel({
  title,
  countLabel,
  newLabel,
  listLabel,
  loadingLabel,
  emptyTitle,
  emptyBody,
  icon,
  items,
  loading,
  errorKey,
  selectedPath,
  onSelect,
  onNew,
  onRename,
  onRetry,
  open,
}: DocumentListPanelProps) {
  const { t } = useTranslation();
  const isMobile = useMediaQuery("(max-width: 900px)");
  const hiddenOnMobile = isMobile && !open;

  return (
    <aside
      className={cx(styles.panel, open && styles.open)}
      aria-label={title}
      aria-hidden={hiddenOnMobile || undefined}
      {...(hiddenOnMobile ? { inert: "" } : {})}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.title}>{title}</h2>
          <span className={styles.count}>{countLabel}</span>
        </div>
        <IconButton
          label={newLabel}
          icon={<Plus aria-hidden="true" />}
          size="sm"
          onClick={onNew}
        />
      </div>

      <div className={styles.body}>
        {loading ? (
          <div className={styles.feedback} role="status">
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
            <span>{loadingLabel}</span>
          </div>
        ) : errorKey ? (
          <div className={cx(styles.feedback, styles.error)} role="alert">
            <AlertTriangle aria-hidden="true" />
            <span>{t(`errors.${errorKey}`)}</span>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {t("common.retry")}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className={styles.feedback}>
            {icon}
            <strong>{emptyTitle}</strong>
            <span>{emptyBody}</span>
          </div>
        ) : (
          <ul className={styles.list} aria-label={listLabel}>
            {items.map((item) => {
              const selected = item.path === selectedPath;
              const itemButton = (
                <button
                  type="button"
                  className={cx(styles.itemButton, selected && styles.selected)}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => onSelect(item.path, item.title)}
                  onKeyDown={(event) => {
                    if (event.key === "F2" && onRename) {
                      event.preventDefault();
                      event.stopPropagation();
                      onRename(item);
                    }
                  }}
                  title={item.path}
                >
                  <span className={styles.itemIcon} aria-hidden="true">
                    {icon}
                  </span>
                  <span className={styles.itemText}>
                    <span className={styles.itemTitle}>{item.title}</span>
                    <span className={styles.itemPath}>{item.path}</span>
                  </span>
                </button>
              );

              return (
                <li key={item.path}>
                  <ContextMenu.Root>
                    <ContextMenu.Trigger asChild>{itemButton}</ContextMenu.Trigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Content
                        className={styles.menu}
                        collisionPadding={8}
                        aria-label={t("documents.contextMenuLabel", {
                          title: item.title,
                        })}
                      >
                        <ContextMenu.Item
                          className={styles.menuItem}
                          onSelect={() => onSelect(item.path, item.title)}
                        >
                          <ExternalLink aria-hidden="true" />
                          <span>{t("documents.contextOpen")}</span>
                        </ContextMenu.Item>
                        {onRename ? (
                          <ContextMenu.Item
                            className={styles.menuItem}
                            onSelect={() => onRename(item)}
                          >
                            <Pencil aria-hidden="true" />
                            <span>{t("documents.contextRename")}</span>
                            <span className={styles.shortcut} aria-hidden="true">
                              F2
                            </span>
                          </ContextMenu.Item>
                        ) : null}
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
