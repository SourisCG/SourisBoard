import { useTranslation } from "react-i18next";
import { Minus, Square, X, Copy, PanelLeftOpen } from "lucide-react";
import { IconButton } from "@/shared/ui/IconButton";
import { BrandLogo } from "@/shared/ui/BrandLogo";
import { useWindowControls } from "@/shared/lib/window";
import styles from "@/shared/layout/TitleBar.module.css";

export interface TitleBarProps {
  vaultName?: string;
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
}

export function TitleBar({
  vaultName,
  sidebarHidden = false,
  onToggleSidebar,
}: TitleBarProps) {
  const { t } = useTranslation();
  const { maximized, minimize, toggleMaximize, close } = useWindowControls();

  return (
    <header className={styles.titlebar}>
      {sidebarHidden && onToggleSidebar ? (
        <div className={styles.sidebarToggle}>
          <IconButton
            label={t("sidebar.expand")}
            icon={<PanelLeftOpen aria-hidden="true" />}
            size="sm"
            onClick={onToggleSidebar}
          />
        </div>
      ) : null}
      <div
        className={styles.dragRegion}
        data-tauri-drag-region
        onDoubleClick={toggleMaximize}
      >
        <span className={styles.wordmark}>
          <BrandLogo size={18} className={styles.logo} />
          <span className={styles.appName}>{t("app.name")}</span>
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
