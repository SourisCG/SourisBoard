import { useTranslation } from "react-i18next";
import { FileText, FolderGit2, PenTool, Sparkles } from "lucide-react";
import type { VaultSummary } from "@/lib/tauri";
import { Button } from "@/components/Button";
import styles from "./Workspace.module.css";

export interface WorkspaceProps {
  vault: VaultSummary;
  onNewNote?: () => void;
  onNewDrawing?: () => void;
}

export function Workspace({ vault, onNewNote, onNewDrawing }: WorkspaceProps) {
  const { t } = useTranslation();

  return (
    <main className={styles.workspace}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>{vault.name}</h1>
          <p>{vault.path}</p>
        </div>
        <span className={styles.localBadge}>
          <FolderGit2 aria-hidden="true" />
          {t("vault.gitFriendly")}
        </span>
      </header>

      <section className={styles.hero} aria-labelledby="empty-title">
        <div className={styles.heroGlow} aria-hidden="true" />
        <span className={styles.heroIcon}>
          <Sparkles aria-hidden="true" />
        </span>
        <h2 id="empty-title">{t("vault.emptyTitle")}</h2>
        <p>{t("vault.emptyBody")}</p>
        <div className={styles.actions}>
          <Button
            icon={<FileText aria-hidden="true" />}
            onClick={onNewNote}
            disabled={!onNewNote}
          >
            {t("vault.newNote")}
          </Button>
          <Button
            variant="secondary"
            icon={<PenTool aria-hidden="true" />}
            onClick={onNewDrawing}
            disabled={!onNewDrawing}
          >
            {t("vault.newDrawing")}
          </Button>
        </div>
      </section>

      <footer className={styles.footer}>
        <span>{t("vault.gitHint")}</span>
      </footer>
    </main>
  );
}
