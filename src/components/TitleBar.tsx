import { useTranslation } from "react-i18next";
import { Minus, Square, X, Copy } from "lucide-react";
import { Logo } from "./Logo";
import { IconButton } from "./IconButton";
import { useWindowControls } from "@/lib/window";
import styles from "./TitleBar.module.css";

export function TitleBar({ vaultName }: { vaultName?: string }) {
  const { t } = useTranslation();
  const { maximized, minimize, toggleMaximize, close } = useWindowControls();

  return (
    <header className={styles.titlebar}>
      <div
        className={styles.dragRegion}
        data-tauri-drag-region
        onDoubleClick={toggleMaximize}
      >
        <Logo size={19} />
        <span className={styles.wordmark}>
          <span className={styles.appName}>{t("app.name")}</span>
          <span className={styles.wordmarkAccent} aria-hidden="true" />
        </span>
        {vaultName ? (
          <>
            <span className={styles.separator} aria-hidden="true">
              /
            </span>
            <span className={styles.vaultName}>{vaultName}</span>
          </>
        ) : null}
      </div>
      <div className={styles.controls}>
        <IconButton
          label={t("titlebar.minimize")}
          icon={<Minus aria-hidden="true" />}
          className={styles.control}
          onClick={minimize}
        />
        <IconButton
          label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
          icon={
            maximized ? (
              <Copy aria-hidden="true" className={styles.restoreIcon} />
            ) : (
              <Square aria-hidden="true" />
            )
          }
          className={styles.control}
          onClick={toggleMaximize}
        />
        <IconButton
          label={t("titlebar.close")}
          icon={<X aria-hidden="true" />}
          className={`${styles.control} ${styles.close}`}
          onClick={close}
        />
      </div>
    </header>
  );
}
